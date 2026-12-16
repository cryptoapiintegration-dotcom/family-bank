use cosmwasm_std::{Uint128, Uint256};

use crate::error::ContractError;
use crate::state::{Config, SavingsVault};

pub const SECONDS_PER_YEAR: u128 = 31_536_000;
pub const BPS_SCALE: u128 = 10_000;
pub const ACCRUAL_DENOM: u128 = SECONDS_PER_YEAR * BPS_SCALE;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccrualStep {
    pub elapsed_secs: u64,
    pub delta_interest: Uint128,
    pub new_remainder_num: Uint256,
}

pub fn compute_accrual(
    principal: Uint128,
    rate_bps: u32,
    last_accrual_ts: u64,
    remainder_num: Uint256,
    now_ts: u64,
) -> Result<AccrualStep, ContractError> {
    if now_ts <= last_accrual_ts {
        return Ok(AccrualStep {
            elapsed_secs: 0,
            delta_interest: Uint128::zero(),
            new_remainder_num: remainder_num,
        });
    }

    let dt = now_ts - last_accrual_ts;
    let denom = Uint256::from(ACCRUAL_DENOM);

    let product = Uint256::from(principal.u128())
        .checked_mul(Uint256::from(rate_bps as u128))
        .map_err(|_| ContractError::Overflow {})?
        .checked_mul(Uint256::from(dt as u128))
        .map_err(|_| ContractError::Overflow {})?;

    let numerator = product
        .checked_add(remainder_num)
        .map_err(|_| ContractError::Overflow {})?;

    let delta_u256 = numerator
        .checked_div(denom)
        .map_err(|_| ContractError::Overflow {})?;
    let new_rem = numerator
        .checked_rem(denom)
        .map_err(|_| ContractError::Overflow {})?;

    let delta_u128 = Uint128::try_from(delta_u256).map_err(|_| ContractError::Overflow {})?;

    Ok(AccrualStep {
        elapsed_secs: dt,
        delta_interest: delta_u128,
        new_remainder_num: new_rem,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckpointOutcome {
    pub elapsed_secs: u64,
    pub paid_from_reserve: Uint128,
    pub unfunded_added: Uint128,
    pub reserve_depleted: bool,
}

pub fn checkpoint_accrual(
    vault: &mut SavingsVault,
    config: &mut Config,
    now_ts: u64,
) -> Result<CheckpointOutcome, ContractError> {
    let step = compute_accrual(
        vault.principal,
        vault.rate_bps,
        vault.last_accrual_ts,
        vault.remainder_num,
        now_ts,
    )?;

    if step.elapsed_secs == 0 {
        return Ok(CheckpointOutcome {
            elapsed_secs: 0,
            paid_from_reserve: Uint128::zero(),
            unfunded_added: Uint128::zero(),
            reserve_depleted: false,
        });
    }

    let delta = step.delta_interest;
    let (paid, unfunded, depleted) = if config.interest_reserve_urub >= delta {
        config.interest_reserve_urub = config
            .interest_reserve_urub
            .checked_sub(delta)
            .map_err(|_| ContractError::Overflow {})?;
        (delta, Uint128::zero(), false)
    } else {
        let avail = config.interest_reserve_urub;
        config.interest_reserve_urub = Uint128::zero();
        let shortfall = delta
            .checked_sub(avail)
            .map_err(|_| ContractError::Overflow {})?;
        (avail, shortfall, true)
    };

    vault.accrued_unpaid = vault
        .accrued_unpaid
        .checked_add(paid)
        .map_err(|_| ContractError::Overflow {})?;
    vault.unfunded_interest_urub = vault
        .unfunded_interest_urub
        .checked_add(unfunded)
        .map_err(|_| ContractError::Overflow {})?;
    vault.total_interest_earned = vault
        .total_interest_earned
        .checked_add(paid)
        .map_err(|_| ContractError::Overflow {})?;
    vault.remainder_num = step.new_remainder_num;
    vault.last_accrual_ts = now_ts;
    vault.accrual_seq = vault.accrual_seq.saturating_add(1);

    Ok(CheckpointOutcome {
        elapsed_secs: step.elapsed_secs,
        paid_from_reserve: paid,
        unfunded_added: unfunded,
        reserve_depleted: depleted,
    })
}
