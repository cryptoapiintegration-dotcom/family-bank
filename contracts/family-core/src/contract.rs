use cosmwasm_std::{
    entry_point, to_json_binary, Addr, BankMsg, Binary, Coin, Deps, DepsMut, Env, Event,
    MessageInfo, Order, Response, StdResult, Uint128, Uint256,
};

use crate::accrual::{checkpoint_accrual, compute_accrual};
use crate::addr_hex::{bech32_hrp, bech32_to_eip55, eip55_to_bech32};
use crate::error::ContractError;
use crate::msg::{
    CurrencyConversionEntry, CurrencyConversionResponse, ExecuteMsg, InstantiateMsg, MemberEntry,
    MemberRoleResponse, MembersResponse, PreviewVaultResponse, QueryMsg, TasksResponse,
    VaultsResponse, WithdrawalPolicyInput,
};
use crate::state::{
    ChildSpendPolicy, Config, ConversionRateConfig, Role, SavingsVault, Task, TaskRecurrence,
    TaskStatus, WithdrawalPolicy, CHILD_POLICIES, CONFIG, CONVERSION_RATES, MAX_RATE_BPS,
    REDEMPTION_RESERVES, ROLES, TASKS, VAULTS,
};

const SECONDS_PER_DAY: u64 = 86_400;
const SECONDS_PER_WEEK: u64 = 604_800;
const ALLOWED_CURRENCY_DENOMS: [&str; 3] = ["urub", "uusd", "ueur"];

fn is_allowed_reward_denom(config: &Config, denom: &str) -> bool {
    if denom.is_empty() || denom == "ufct" {
        return false;
    }
    denom == config.bonus_denom
        || denom == config.rub_denom
        || ALLOWED_CURRENCY_DENOMS.contains(&denom)
}

fn recurrence_str(r: TaskRecurrence) -> &'static str {
    match r {
        TaskRecurrence::OneTime => "one_time",
        TaskRecurrence::Daily => "daily",
        TaskRecurrence::Weekly => "weekly",
        TaskRecurrence::Repeatable => "repeatable",
    }
}

fn resolve_input_addr(deps: Deps, hrp_hint: &str, input: &str) -> Result<Addr, ContractError> {
    let trimmed = input.trim();
    if trimmed.starts_with("0x") || trimmed.starts_with("0X") {
        let hrp = bech32_hrp(hrp_hint).ok_or_else(|| ContractError::InvalidAddress {
            address: input.to_string(),
            reason: "cannot determine active Bech32 prefix".to_string(),
        })?;
        let b32 = eip55_to_bech32(trimmed, &hrp).map_err(|reason| ContractError::InvalidAddress {
            address: input.to_string(),
            reason,
        })?;
        return Ok(deps.api.addr_validate(&b32)?);
    }
    Ok(deps.api.addr_validate(trimmed)?)
}

fn resolve_query_addr(deps: Deps, env: &Env, input: &str) -> StdResult<Addr> {
    let trimmed = input.trim();
    if trimmed.starts_with("0x") || trimmed.starts_with("0X") {
        let hrp = CONFIG
            .may_load(deps.storage)?
            .and_then(|c| bech32_hrp(c.admin.as_str()))
            .or_else(|| bech32_hrp(env.contract.address.as_str()))
            .ok_or_else(|| {
                cosmwasm_std::StdError::generic_err("cannot determine active Bech32 prefix")
            })?;
        let b32 = eip55_to_bech32(trimmed, &hrp)
            .map_err(cosmwasm_std::StdError::generic_err)?;
        return deps.api.addr_validate(&b32);
    }
    deps.api.addr_validate(trimmed)
}

fn add_addr_attr(mut ev: Event, key: &str, addr: &Addr) -> Event {
    ev = ev.add_attribute(key, addr.as_str());
    if let Some(hex) = bech32_to_eip55(addr.as_str()) {
        ev = ev.add_attribute(format!("{key}_hex"), hex);
    }
    ev
}

#[entry_point]
pub fn instantiate(
    deps: DepsMut,
    _env: Env,
    info: MessageInfo,
    msg: InstantiateMsg,
) -> Result<Response, ContractError> {
    if msg.urub_per_bonus_num == 0 || msg.bonus_den == 0 {
        return Err(ContractError::InvalidConversionRate {});
    }

    let config = Config {
        admin: info.sender.clone(),
        rub_denom: msg.rub_denom,
        bonus_denom: msg.bonus_denom,
        urub_per_bonus_num: msg.urub_per_bonus_num,
        bonus_den: msg.bonus_den,
        min_convert_ubonus: msg.min_convert_ubonus,
        interest_reserve_urub: Uint128::zero(),
        bonus_redemption_reserve_urub: Uint128::zero(),
        bonus_emission_pool_ubonus: Uint128::zero(),
        clock_pulse_seq: 0,
        next_task_id: 1,
        next_vault_id: 1,
    };
    CONFIG.save(deps.storage, &config)?;
    CONVERSION_RATES.save(
        deps.storage,
        &config.rub_denom,
        &ConversionRateConfig {
            amount_per_bonus_num: msg.urub_per_bonus_num,
            bonus_den: msg.bonus_den,
            min_convert_ubonus: msg.min_convert_ubonus,
        },
    )?;

    ROLES.save(deps.storage, &info.sender, &Role::Parent)?;

    for p in msg.initial_parents {
        let addr = resolve_input_addr(deps.as_ref(), info.sender.as_str(), &p)?;
        ROLES.save(deps.storage, &addr, &Role::Parent)?;
    }
    for c in msg.initial_children {
        let addr = resolve_input_addr(deps.as_ref(), info.sender.as_str(), &c)?;
        ROLES.save(deps.storage, &addr, &Role::Child)?;
    }

    let mut resp = Response::new()
        .add_attribute("action", "instantiate")
        .add_attribute("admin", info.sender.as_str());
    if let Some(admin_hex) = bech32_to_eip55(info.sender.as_str()) {
        resp = resp.add_attribute("admin_hex", admin_hex);
    }
    Ok(resp)
}

#[entry_point]
pub fn execute(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    msg: ExecuteMsg,
) -> Result<Response, ContractError> {
    match msg {
        ExecuteMsg::RegisterMember { address, role } => {
            exec_register_member(deps, info, address, role)
        }
        ExecuteMsg::UpdateMemberRole { address, role } => {
            exec_register_member(deps, info, address, role)
        }
        ExecuteMsg::SetChildSpendPolicy {
            child,
            daily_limit_urub,
        } => exec_set_child_spend_policy(deps, info, child, daily_limit_urub),
        ExecuteMsg::SetConversionRate {
            urub_per_bonus_num,
            bonus_den,
            min_convert_ubonus,
        } => exec_set_conversion_rate(
            deps,
            info,
            urub_per_bonus_num,
            bonus_den,
            min_convert_ubonus,
        ),
        ExecuteMsg::SetCurrencyConversionRate {
            denom,
            amount_per_bonus_num,
            bonus_den,
            min_convert_ubonus,
        } => exec_set_currency_conversion_rate(
            deps,
            info,
            denom,
            amount_per_bonus_num,
            bonus_den,
            min_convert_ubonus,
        ),
        ExecuteMsg::AwardBonus {
            child,
            amount_ubonus,
            reason,
        } => exec_award_bonus(deps, info, child, amount_ubonus, reason),
        ExecuteMsg::FundInterestReserve {} => exec_fund_interest_reserve(deps, info),
        ExecuteMsg::FundRedemptionReserve {} => exec_fund_redemption_reserve(deps, info),
        ExecuteMsg::FundBonusPool {} => exec_fund_bonus_pool(deps, info),
        ExecuteMsg::RecordExpense { memo } => exec_record_expense(deps, env, info, memo),
        ExecuteMsg::CreateTask {
            title,
            description,
            reward_denom,
            reward_amount,
            reward_ubonus,
            assignee,
            due_ts,
            recurrence,
        } => exec_create_task(
            deps,
            env,
            info,
            title,
            description,
            reward_denom,
            reward_amount,
            reward_ubonus,
            assignee,
            due_ts,
            recurrence,
        ),
        ExecuteMsg::ClaimTask { task_id } => exec_claim_task(deps, env, info, task_id),
        ExecuteMsg::SubmitTask { task_id, note } => exec_submit_task(deps, env, info, task_id, note),
        ExecuteMsg::ApproveTask {
            task_id,
            expected_round,
        } => exec_approve_task(deps, env, info, task_id, expected_round),
        ExecuteMsg::RejectTask { task_id, reason } => {
            exec_reject_task(deps, env, info, task_id, reason)
        }
        ExecuteMsg::CancelTask { task_id } => exec_cancel_task(deps, env, info, task_id),
        ExecuteMsg::ConvertBonus {
            target_denom,
            auto_deposit_vault_id,
            min_block_time,
        } => exec_convert_bonus(
            deps,
            env,
            info,
            target_denom,
            auto_deposit_vault_id,
            min_block_time,
        ),
        ExecuteMsg::CreateVault {
            owner,
            title,
            goal_amount,
            rate_bps,
            withdrawal_policy,
        } => exec_create_vault(deps, env, info, owner, title, goal_amount, rate_bps, withdrawal_policy),
        ExecuteMsg::UpdateVaultRate {
            vault_id,
            rate_bps,
            min_block_time,
        } => exec_update_vault_rate(deps, env, info, vault_id, rate_bps, min_block_time),
        ExecuteMsg::ApproveEarlyWithdrawal { vault_id } => {
            exec_approve_early_withdrawal(deps, info, vault_id)
        }
        ExecuteMsg::DepositToVault {
            vault_id,
            min_block_time,
        } => exec_deposit_to_vault(deps, env, info, vault_id, min_block_time),
        ExecuteMsg::AccrueVault {
            vault_id,
            min_block_time,
        } => exec_accrue_vault(deps, env, info, vault_id, min_block_time),
        ExecuteMsg::ClaimInterest {
            vault_id,
            min_block_time,
        } => exec_claim_interest(deps, env, info, vault_id, min_block_time),
        ExecuteMsg::CapitalizeInterest {
            vault_id,
            min_block_time,
        } => exec_capitalize_interest(deps, env, info, vault_id, min_block_time),
        ExecuteMsg::WithdrawFromVault {
            vault_id,
            amount,
            min_block_time,
        } => exec_withdraw_from_vault(deps, env, info, vault_id, amount, min_block_time),
        ExecuteMsg::CloseVault {
            vault_id,
            min_block_time,
        } => exec_close_vault(deps, env, info, vault_id, min_block_time),
        ExecuteMsg::TouchClock {} => exec_touch_clock(deps, env, info),
    }
}

fn require_parent(deps: Deps, sender: &Addr) -> Result<(), ContractError> {
    match ROLES.may_load(deps.storage, sender)? {
        Some(Role::Parent) => Ok(()),
        _ => Err(ContractError::Unauthorized {}),
    }
}

fn require_member(deps: Deps, sender: &Addr) -> Result<Role, ContractError> {
    ROLES
        .may_load(deps.storage, sender)?
        .ok_or(ContractError::Unauthorized {})
}

fn require_child(deps: Deps, sender: &Addr) -> Result<(), ContractError> {
    match ROLES.may_load(deps.storage, sender)? {
        Some(Role::Child) => Ok(()),
        _ => Err(ContractError::Unauthorized {}),
    }
}

fn require_fresh_block_time(env: &Env, min_block_time: Option<u64>) -> Result<(), ContractError> {
    if let Some(min_ts) = min_block_time {
        let now = env.block.time.seconds();
        if now < min_ts {
            return Err(ContractError::StaleBlockTime {
                block_time: now,
                min_block_time: min_ts,
            });
        }
    }
    Ok(())
}

fn single_coin(info: &MessageInfo, expected_denom: &str) -> Result<Uint128, ContractError> {
    if info.funds.len() != 1 || info.funds[0].denom != expected_denom {
        return Err(ContractError::InvalidFunds {
            expected: expected_denom.to_string(),
        });
    }
    let amount = info.funds[0].amount;
    if amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    Ok(amount)
}

fn is_supported_money_denom(config: &Config, denom: &str) -> bool {
    denom == config.rub_denom || denom == "uusd" || denom == "ueur"
}

fn single_money_coin(info: &MessageInfo, config: &Config) -> Result<Coin, ContractError> {
    if info.funds.len() != 1 {
        return Err(ContractError::InvalidFunds {
            expected: format!("{}, uusd, or ueur", config.rub_denom),
        });
    }
    let coin = info.funds[0].clone();
    if !is_supported_money_denom(config, &coin.denom) {
        return Err(ContractError::UnsupportedDenom { denom: coin.denom });
    }
    if coin.amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    Ok(coin)
}

fn exec_register_member(
    deps: DepsMut,
    info: MessageInfo,
    address: String,
    role: Role,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let addr = resolve_input_addr(deps.as_ref(), info.sender.as_str(), &address)?;
    ROLES.save(deps.storage, &addr, &role)?;

    let role_str = match role {
        Role::Parent => "parent",
        Role::Child => "child",
    };

    let ev = add_addr_attr(Event::new("member_registered"), "address", &addr)
        .add_attribute("role", role_str);
    Ok(Response::new().add_event(ev))
}

fn exec_set_child_spend_policy(
    deps: DepsMut,
    info: MessageInfo,
    child: String,
    daily_limit_urub: Uint128,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let child_addr = resolve_input_addr(deps.as_ref(), info.sender.as_str(), &child)?;
    let mut policy = CHILD_POLICIES
        .may_load(deps.storage, &child_addr)?
        .unwrap_or(ChildSpendPolicy {
            daily_limit_urub: Uint128::zero(),
            spent_today_urub: Uint128::zero(),
            last_spend_day: 0,
        });
    policy.daily_limit_urub = daily_limit_urub;
    CHILD_POLICIES.save(deps.storage, &child_addr, &policy)?;

    let ev = add_addr_attr(Event::new("child_policy_updated"), "child", &child_addr)
        .add_attribute("daily_limit_urub", daily_limit_urub);
    Ok(Response::new().add_event(ev))
}

fn exec_set_conversion_rate(
    deps: DepsMut,
    info: MessageInfo,
    urub_per_bonus_num: u128,
    bonus_den: u128,
    min_convert_ubonus: Uint128,
) -> Result<Response, ContractError> {
    let config = CONFIG.load(deps.storage)?;
    exec_set_currency_conversion_rate(
        deps,
        info,
        config.rub_denom,
        urub_per_bonus_num,
        bonus_den,
        min_convert_ubonus,
    )
}

fn exec_set_currency_conversion_rate(
    deps: DepsMut,
    info: MessageInfo,
    denom: String,
    amount_per_bonus_num: u128,
    bonus_den: u128,
    min_convert_ubonus: Uint128,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    if amount_per_bonus_num == 0 || bonus_den == 0 {
        return Err(ContractError::InvalidConversionRate {});
    }
    let mut config = CONFIG.load(deps.storage)?;
    if !is_supported_money_denom(&config, &denom) {
        return Err(ContractError::UnsupportedDenom { denom });
    }
    CONVERSION_RATES.save(
        deps.storage,
        &denom,
        &ConversionRateConfig {
            amount_per_bonus_num,
            bonus_den,
            min_convert_ubonus,
        },
    )?;
    if denom == config.rub_denom {
        config.urub_per_bonus_num = amount_per_bonus_num;
        config.bonus_den = bonus_den;
        config.min_convert_ubonus = min_convert_ubonus;
        CONFIG.save(deps.storage, &config)?;
    }

    let mut ev = Event::new("conversion_rate_updated")
        .add_attribute("denom", denom.clone())
        .add_attribute("amount_per_bonus_num", amount_per_bonus_num.to_string())
        .add_attribute("bonus_den", bonus_den.to_string())
        .add_attribute("min_convert_ubonus", min_convert_ubonus);
    if denom == config.rub_denom {
        ev = ev.add_attribute("urub_per_bonus_num", amount_per_bonus_num.to_string());
    }

    Ok(Response::new().add_event(ev))
}

fn exec_award_bonus(
    deps: DepsMut,
    info: MessageInfo,
    child: String,
    amount_ubonus: Uint128,
    reason: String,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    if amount_ubonus.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    let reason_trimmed = reason.trim().to_string();
    if reason_trimmed.is_empty() {
        return Err(ContractError::EmptyReason {});
    }
    let child_addr = resolve_input_addr(deps.as_ref(), info.sender.as_str(), &child)?;
    let _ = require_member(deps.as_ref(), &child_addr)?;

    let mut config = CONFIG.load(deps.storage)?;
    if config.bonus_emission_pool_ubonus < amount_ubonus {
        return Err(ContractError::InsufficientBonusPool {
            available: config.bonus_emission_pool_ubonus,
            required: amount_ubonus,
        });
    }
    config.bonus_emission_pool_ubonus = config
        .bonus_emission_pool_ubonus
        .checked_sub(amount_ubonus)
        .map_err(|_| ContractError::Overflow {})?;
    CONFIG.save(deps.storage, &config)?;

    let send_msg = BankMsg::Send {
        to_address: child_addr.to_string(),
        amount: vec![Coin::new(amount_ubonus, config.bonus_denom)],
    };

    let ev = add_addr_attr(Event::new("bonus_awarded"), "child", &child_addr);
    let ev = add_addr_attr(ev, "sender", &info.sender)
        .add_attribute("amount_ubonus", amount_ubonus)
        .add_attribute("reason", reason_trimmed);
    Ok(Response::new().add_message(send_msg).add_event(ev))
}

fn exec_fund_interest_reserve(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let mut config = CONFIG.load(deps.storage)?;
    let amount = single_coin(&info, &config.rub_denom)?;
    let mut remaining = amount;

    let vault_ids: Vec<u64> = VAULTS
        .keys(deps.storage, None, None, Order::Ascending)
        .collect::<StdResult<Vec<_>>>()?;

    let mut settled_total = Uint128::zero();
    let mut bank_msgs: Vec<BankMsg> = Vec::new();
    let mut payout_events: Vec<Event> = Vec::new();
    for vid in vault_ids {
        if remaining.is_zero() {
            break;
        }
        let mut vault = VAULTS.load(deps.storage, vid)?;
        if !vault.unfunded_interest_urub.is_zero() {
            let pay = remaining.min(vault.unfunded_interest_urub);
            vault.unfunded_interest_urub = vault
                .unfunded_interest_urub
                .checked_sub(pay)
                .map_err(|_| ContractError::Overflow {})?;
            if vault.closed {
                bank_msgs.push(BankMsg::Send {
                    to_address: vault.owner.to_string(),
                    amount: vec![Coin::new(pay, config.rub_denom.clone())],
                });
                payout_events.push(
                    add_addr_attr(
                        Event::new("interest_payout").add_attribute("vault_id", vid.to_string()),
                        "owner",
                        &vault.owner,
                    )
                    .add_attribute("amount", pay),
                );
            } else {
                vault.accrued_unpaid = vault
                    .accrued_unpaid
                    .checked_add(pay)
                    .map_err(|_| ContractError::Overflow {})?;
            }
            vault.total_interest_earned = vault
                .total_interest_earned
                .checked_add(pay)
                .map_err(|_| ContractError::Overflow {})?;
            remaining = remaining
                .checked_sub(pay)
                .map_err(|_| ContractError::Overflow {})?;
            settled_total = settled_total
                .checked_add(pay)
                .map_err(|_| ContractError::Overflow {})?;
            VAULTS.save(deps.storage, vid, &vault)?;
        }
    }

    config.interest_reserve_urub = config
        .interest_reserve_urub
        .checked_add(remaining)
        .map_err(|_| ContractError::Overflow {})?;
    CONFIG.save(deps.storage, &config)?;

    Ok(Response::new()
        .add_messages(bank_msgs)
        .add_events(payout_events)
        .add_event(
            Event::new("interest_reserve_funded")
                .add_attribute("amount", amount)
                .add_attribute("settled_unfunded", settled_total)
                .add_attribute("interest_reserve_urub", config.interest_reserve_urub),
        ))
}

fn exec_fund_redemption_reserve(
    deps: DepsMut,
    info: MessageInfo,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let mut config = CONFIG.load(deps.storage)?;
    let coin = single_money_coin(&info, &config)?;
    let current = if coin.denom == config.rub_denom {
        config.bonus_redemption_reserve_urub
    } else {
        REDEMPTION_RESERVES
            .may_load(deps.storage, &coin.denom)?
            .unwrap_or_default()
    };
    let next_reserve = current
        .checked_add(coin.amount)
        .map_err(|_| ContractError::Overflow {})?;
    REDEMPTION_RESERVES.save(deps.storage, &coin.denom, &next_reserve)?;
    if coin.denom == config.rub_denom {
        config.bonus_redemption_reserve_urub = next_reserve;
        CONFIG.save(deps.storage, &config)?;
    }

    Ok(Response::new().add_event(
        Event::new("redemption_reserve_funded")
            .add_attribute("denom", coin.denom)
            .add_attribute("amount", coin.amount)
            .add_attribute("reserve", next_reserve)
            .add_attribute(
                "bonus_redemption_reserve_urub",
                config.bonus_redemption_reserve_urub,
            ),
    ))
}

fn exec_fund_bonus_pool(deps: DepsMut, info: MessageInfo) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let mut config = CONFIG.load(deps.storage)?;
    let amount = single_coin(&info, &config.bonus_denom)?;
    config.bonus_emission_pool_ubonus = config
        .bonus_emission_pool_ubonus
        .checked_add(amount)
        .map_err(|_| ContractError::Overflow {})?;
    CONFIG.save(deps.storage, &config)?;

    Ok(Response::new().add_event(
        Event::new("bonus_pool_funded")
            .add_attribute("amount", amount)
            .add_attribute(
                "bonus_emission_pool_ubonus",
                config.bonus_emission_pool_ubonus,
            ),
    ))
}

fn exec_record_expense(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    memo: Option<String>,
) -> Result<Response, ContractError> {
    let role = require_member(deps.as_ref(), &info.sender)?;
    let config = CONFIG.load(deps.storage)?;
    let coin = single_money_coin(&info, &config)?;

    if role == Role::Child && coin.denom == config.rub_denom {
        if let Some(mut policy) = CHILD_POLICIES.may_load(deps.storage, &info.sender)? {
            if !policy.daily_limit_urub.is_zero() {
                let today = env.block.time.seconds() / SECONDS_PER_DAY;
                if policy.last_spend_day != today {
                    policy.last_spend_day = today;
                    policy.spent_today_urub = Uint128::zero();
                }
                let next_spent = policy
                    .spent_today_urub
                    .checked_add(coin.amount)
                    .map_err(|_| ContractError::Overflow {})?;
                if next_spent > policy.daily_limit_urub {
                    return Err(ContractError::SpendLimitExceeded {
                        limit: policy.daily_limit_urub,
                        spent: policy.spent_today_urub,
                        requested: coin.amount,
                    });
                }
                policy.spent_today_urub = next_spent;
                CHILD_POLICIES.save(deps.storage, &info.sender, &policy)?;
            }
        }
    }

    let burn_msg = BankMsg::Burn {
        amount: vec![coin.clone()],
    };

    let mut ev = add_addr_attr(Event::new("expense_recorded"), "spender", &info.sender)
        .add_attribute("denom", coin.denom)
        .add_attribute("amount", coin.amount);
    if let Some(m) = memo {
        ev = ev.add_attribute("memo", m);
    }

    Ok(Response::new().add_message(burn_msg).add_event(ev))
}

#[allow(clippy::too_many_arguments)]
fn exec_create_task(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    title: String,
    description: String,
    reward_denom: Option<String>,
    reward_amount: Option<Uint128>,
    reward_ubonus: Option<Uint128>,
    assignee: Option<String>,
    due_ts: Option<u64>,
    recurrence: TaskRecurrence,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;

    let mut config = CONFIG.load(deps.storage)?;
    let denom = match reward_denom {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => config.bonus_denom.clone(),
    };
    if !is_allowed_reward_denom(&config, &denom) {
        return Err(ContractError::InvalidRewardDenom { denom });
    }

    let amount = match (reward_amount, reward_ubonus) {
        (Some(a), _) => a,
        (None, Some(b)) => b,
        (None, None) => Uint128::zero(),
    };
    if amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }
    let task_reward_ubonus = if denom == config.bonus_denom {
        amount
    } else {
        Uint128::zero()
    };

    let assignee_addr = match assignee {
        Some(a) if !a.is_empty() => {
            let validated = resolve_input_addr(deps.as_ref(), info.sender.as_str(), &a)?;
            if ROLES.may_load(deps.storage, &validated)? != Some(Role::Child) {
                return Err(ContractError::InvalidAssigneeRole {
                    address: validated.to_string(),
                });
            }
            Some(validated)
        }
        _ => None,
    };

    let task_id = config.next_task_id;
    config.next_task_id = config.next_task_id.saturating_add(1);
    CONFIG.save(deps.storage, &config)?;

    let status = if assignee_addr.is_some() {
        TaskStatus::InProgress
    } else {
        TaskStatus::Open
    };
    let now = env.block.time.seconds();

    let task = Task {
        task_id,
        title: title.clone(),
        description,
        reward_denom: denom.clone(),
        reward_amount: amount,
        reward_ubonus: task_reward_ubonus,
        recurrence,
        creator: info.sender.clone(),
        fixed_assignee: assignee_addr.clone(),
        assignee: assignee_addr.clone(),
        status,
        due_ts,
        submission_note: None,
        reject_reason: None,
        completed_count: 0,
        round: 1,
        last_approved_ts: None,
        created_ts: now,
        updated_ts: now,
    };
    TASKS.save(deps.storage, task_id, &task)?;

    let mut ev = Event::new("task_created")
        .add_attribute("task_id", task_id.to_string())
        .add_attribute("title", title)
        .add_attribute("reward_denom", denom)
        .add_attribute("reward_amount", amount)
        .add_attribute("reward_ubonus", task_reward_ubonus)
        .add_attribute("recurrence", recurrence_str(recurrence));
    ev = add_addr_attr(ev, "creator", &info.sender);
    if let Some(a) = assignee_addr {
        ev = add_addr_attr(ev, "assignee", &a);
    }

    Ok(Response::new().add_event(ev))
}

fn exec_claim_task(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    task_id: u64,
) -> Result<Response, ContractError> {
    require_child(deps.as_ref(), &info.sender)?;
    let mut task = TASKS
        .may_load(deps.storage, task_id)?
        .ok_or(ContractError::TaskNotFound { task_id })?;

    if task.status != TaskStatus::Open || task.assignee.is_some() {
        return Err(ContractError::TaskAlreadyClaimed { task_id });
    }

    task.assignee = Some(info.sender.clone());
    task.status = TaskStatus::InProgress;
    task.updated_ts = env.block.time.seconds();
    TASKS.save(deps.storage, task_id, &task)?;

    let ev = add_addr_attr(
        Event::new("task_claimed").add_attribute("task_id", task_id.to_string()),
        "assignee",
        &info.sender,
    );
    Ok(Response::new().add_event(ev))
}

fn exec_submit_task(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    task_id: u64,
    note: Option<String>,
) -> Result<Response, ContractError> {
    require_child(deps.as_ref(), &info.sender)?;
    let mut task = TASKS
        .may_load(deps.storage, task_id)?
        .ok_or(ContractError::TaskNotFound { task_id })?;

    match task.status {
        TaskStatus::Open => {
            if task.assignee.is_some() && task.assignee.as_ref() != Some(&info.sender) {
                return Err(ContractError::Unauthorized {});
            }
            task.assignee = Some(info.sender.clone());
        }
        TaskStatus::InProgress => {
            if task.assignee.as_ref() != Some(&info.sender) {
                return Err(ContractError::Unauthorized {});
            }
        }
        _ => return Err(ContractError::InvalidTaskState { task_id }),
    }

    task.status = TaskStatus::Submitted;
    task.submission_note = note;
    task.updated_ts = env.block.time.seconds();
    TASKS.save(deps.storage, task_id, &task)?;

    let ev = add_addr_attr(
        Event::new("task_submitted").add_attribute("task_id", task_id.to_string()),
        "assignee",
        &info.sender,
    );
    Ok(Response::new().add_event(ev))
}

fn exec_approve_task(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    task_id: u64,
    expected_round: Option<u64>,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let mut task = TASKS
        .may_load(deps.storage, task_id)?
        .ok_or(ContractError::TaskNotFound { task_id })?;

    if task.status != TaskStatus::Submitted {
        return Err(ContractError::InvalidTaskState { task_id });
    }
    if let Some(exp) = expected_round {
        if exp != task.round {
            return Err(ContractError::InvalidTaskRound {
                task_id,
                expected: exp,
                actual: task.round,
            });
        }
    }
    let assignee = task
        .assignee
        .clone()
        .ok_or(ContractError::InvalidTaskState { task_id })?;

    let mut config = CONFIG.load(deps.storage)?;
    let is_bonus = task.reward_denom == config.bonus_denom;
    if is_bonus {
        if !info.funds.is_empty() {
            return Err(ContractError::UnexpectedFunds {});
        }
        if config.bonus_emission_pool_ubonus < task.reward_amount {
            return Err(ContractError::InsufficientBonusPool {
                available: config.bonus_emission_pool_ubonus,
                required: task.reward_amount,
            });
        }
        config.bonus_emission_pool_ubonus = config
            .bonus_emission_pool_ubonus
            .checked_sub(task.reward_amount)
            .map_err(|_| ContractError::Overflow {})?;
        CONFIG.save(deps.storage, &config)?;
    } else {
        let paid = single_coin(&info, &task.reward_denom)?;
        if paid != task.reward_amount {
            return Err(ContractError::InvalidRewardAmount {
                expected: task.reward_amount,
                actual: paid,
            });
        }
    }

    let approved_round = task.round;
    let now = env.block.time.seconds();
    task.completed_count = task.completed_count.saturating_add(1);
    task.round = task.round.saturating_add(1);
    task.last_approved_ts = Some(now);
    task.updated_ts = now;

    match task.recurrence {
        TaskRecurrence::OneTime => {
            task.status = TaskStatus::Approved;
        }
        TaskRecurrence::Daily | TaskRecurrence::Weekly | TaskRecurrence::Repeatable => {
            task.submission_note = None;
            task.reject_reason = None;
            if let Some(fixed) = task.fixed_assignee.clone() {
                task.assignee = Some(fixed);
                task.status = TaskStatus::InProgress;
            } else {
                task.assignee = None;
                task.status = TaskStatus::Open;
            }
            if let Some(due) = task.due_ts {
                let step = match task.recurrence {
                    TaskRecurrence::Daily => SECONDS_PER_DAY,
                    TaskRecurrence::Weekly => SECONDS_PER_WEEK,
                    _ => 0,
                };
                if step > 0 {
                    let next_due = if due >= now {
                        due.saturating_add(step)
                    } else {
                        let steps = ((now - due) / step).saturating_add(1);
                        due.saturating_add(steps.saturating_mul(step))
                    };
                    task.due_ts = Some(next_due);
                }
            }
        }
    }
    TASKS.save(deps.storage, task_id, &task)?;

    let send_msg = BankMsg::Send {
        to_address: assignee.to_string(),
        amount: vec![Coin::new(task.reward_amount, task.reward_denom.clone())],
    };

    let mut ev = Event::new("task_approved")
        .add_attribute("task_id", task_id.to_string())
        .add_attribute("title", task.title.clone());
    ev = add_addr_attr(ev, "assignee", &assignee);
    ev = add_addr_attr(ev, "approver", &info.sender)
        .add_attribute("reward_denom", task.reward_denom.clone())
        .add_attribute("reward_amount", task.reward_amount)
        .add_attribute("round", approved_round.to_string());
    if is_bonus {
        ev = ev.add_attribute("reward_ubonus", task.reward_amount);
    }

    Ok(Response::new().add_message(send_msg).add_event(ev))
}

fn exec_reject_task(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    task_id: u64,
    reason: Option<String>,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let reason_str = reason
        .map(|r| r.trim().to_string())
        .filter(|r| !r.is_empty())
        .ok_or(ContractError::EmptyReason {})?;

    let mut task = TASKS
        .may_load(deps.storage, task_id)?
        .ok_or(ContractError::TaskNotFound { task_id })?;

    if task.status != TaskStatus::Submitted {
        return Err(ContractError::InvalidTaskState { task_id });
    }

    task.status = TaskStatus::InProgress;
    task.reject_reason = Some(reason_str.clone());
    task.updated_ts = env.block.time.seconds();
    TASKS.save(deps.storage, task_id, &task)?;

    Ok(Response::new().add_event(
        Event::new("task_rejected")
            .add_attribute("task_id", task_id.to_string())
            .add_attribute("reason", reason_str),
    ))
}

fn exec_cancel_task(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    task_id: u64,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let mut task = TASKS
        .may_load(deps.storage, task_id)?
        .ok_or(ContractError::TaskNotFound { task_id })?;

    match task.status {
        TaskStatus::Open | TaskStatus::InProgress | TaskStatus::Submitted => {}
        _ => return Err(ContractError::InvalidTaskState { task_id }),
    }

    task.status = TaskStatus::Cancelled;
    task.updated_ts = env.block.time.seconds();
    TASKS.save(deps.storage, task_id, &task)?;

    Ok(Response::new().add_event(
        Event::new("task_cancelled").add_attribute("task_id", task_id.to_string()),
    ))
}

fn exec_convert_bonus(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    target_denom: Option<String>,
    auto_deposit_vault_id: Option<u64>,
    min_block_time: Option<u64>,
) -> Result<Response, ContractError> {
    let _role = require_member(deps.as_ref(), &info.sender)?;
    let mut config = CONFIG.load(deps.storage)?;
    let bonus_sent = single_coin(&info, &config.bonus_denom)?;

    let target = target_denom
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| config.rub_denom.clone());

    if !is_supported_money_denom(&config, &target) {
        return Err(ContractError::UnsupportedDenom { denom: target });
    }
    if auto_deposit_vault_id.is_some() && target != config.rub_denom {
        return Err(ContractError::VaultCurrencyMismatch {
            rub_denom: config.rub_denom,
        });
    }

    let rate = match CONVERSION_RATES.may_load(deps.storage, &target)? {
        Some(r) => r,
        None if target == config.rub_denom => ConversionRateConfig {
            amount_per_bonus_num: config.urub_per_bonus_num,
            bonus_den: config.bonus_den,
            min_convert_ubonus: config.min_convert_ubonus,
        },
        None => return Err(ContractError::InvalidConversionRate {}),
    };

    if bonus_sent < rate.min_convert_ubonus {
        return Err(ContractError::BelowMinConversion {
            amount: bonus_sent,
            min_amount: rate.min_convert_ubonus,
        });
    }

    let b = bonus_sent.u128();
    let units = b / rate.bonus_den;
    let b_used = units
        .checked_mul(rate.bonus_den)
        .ok_or(ContractError::Overflow {})?;
    if b_used == 0 {
        return Err(ContractError::BelowMinConversion {
            amount: bonus_sent,
            min_amount: Uint128::from(rate.bonus_den),
        });
    }
    let change = b - b_used;
    let amount_out_u128 = units
        .checked_mul(rate.amount_per_bonus_num)
        .ok_or(ContractError::Overflow {})?;
    let amount_out = Uint128::from(amount_out_u128);

    let reserve = if target == config.rub_denom {
        config.bonus_redemption_reserve_urub
    } else {
        REDEMPTION_RESERVES
            .may_load(deps.storage, &target)?
            .unwrap_or_default()
    };
    if reserve < amount_out {
        return Err(ContractError::InsufficientRedemptionReserve {
            available: reserve,
            required: amount_out,
        });
    }
    let next_reserve = reserve
        .checked_sub(amount_out)
        .map_err(|_| ContractError::Overflow {})?;
    REDEMPTION_RESERVES.save(deps.storage, &target, &next_reserve)?;
    if target == config.rub_denom {
        config.bonus_redemption_reserve_urub = next_reserve;
    }

    let mut resp = Response::new().add_message(BankMsg::Burn {
        amount: vec![Coin::new(Uint128::from(b_used), config.bonus_denom.clone())],
    });

    if change > 0 {
        resp = resp.add_message(BankMsg::Send {
            to_address: info.sender.to_string(),
            amount: vec![Coin::new(Uint128::from(change), config.bonus_denom.clone())],
        });
    }

    let urub_out_attr = if target == config.rub_denom {
        amount_out
    } else {
        Uint128::zero()
    };
    let mut ev = add_addr_attr(Event::new("bonus_converted"), "sender", &info.sender)
        .add_attribute("bonus_burned", Uint128::from(b_used))
        .add_attribute("bonus_change", Uint128::from(change))
        .add_attribute("target_denom", target.clone())
        .add_attribute("amount_out", amount_out)
        .add_attribute("urub_out", urub_out_attr);

    if let Some(vault_id) = auto_deposit_vault_id {
        require_fresh_block_time(&env, min_block_time)?;
        let mut vault = VAULTS
            .may_load(deps.storage, vault_id)?
            .ok_or(ContractError::VaultNotFound { vault_id })?;
        if vault.closed {
            return Err(ContractError::VaultClosed { vault_id });
        }
        if vault.owner != info.sender {
            require_parent(deps.as_ref(), &info.sender)?;
        }
        let outcome = checkpoint_accrual(&mut vault, &mut config, env.block.time.seconds())?;
        vault.principal = vault
            .principal
            .checked_add(amount_out)
            .map_err(|_| ContractError::Overflow {})?;
        VAULTS.save(deps.storage, vault_id, &vault)?;
        ev = ev.add_attribute("auto_deposit_vault_id", vault_id.to_string());
        resp = resp.add_event(
            add_addr_attr(
                Event::new("vault_deposited").add_attribute("vault_id", vault_id.to_string()),
                "sender",
                &info.sender,
            )
            .add_attribute("amount", amount_out)
            .add_attribute("principal", vault.principal),
        );
        if outcome.reserve_depleted {
            resp = resp.add_event(
                Event::new("interest_reserve_depleted")
                    .add_attribute("vault_id", vault_id.to_string())
                    .add_attribute("unfunded_added", outcome.unfunded_added),
            );
        }
    } else {
        resp = resp.add_message(BankMsg::Send {
            to_address: info.sender.to_string(),
            amount: vec![Coin::new(amount_out, target)],
        });
    }

    CONFIG.save(deps.storage, &config)?;
    Ok(resp.add_event(ev))
}

#[allow(clippy::too_many_arguments)]
fn exec_create_vault(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    owner: Option<String>,
    title: String,
    goal_amount: Option<Uint128>,
    rate_bps: u32,
    withdrawal_policy: WithdrawalPolicyInput,
) -> Result<Response, ContractError> {
    let role = require_member(deps.as_ref(), &info.sender)?;
    if rate_bps > MAX_RATE_BPS {
        return Err(ContractError::InvalidRate {
            rate_bps,
            max_bps: MAX_RATE_BPS,
        });
    }

    let owner_addr = match owner {
        Some(o) if !o.is_empty() => {
            let validated = resolve_input_addr(deps.as_ref(), info.sender.as_str(), &o)?;
            if validated != info.sender && role != Role::Parent {
                return Err(ContractError::Unauthorized {});
            }
            validated
        }
        _ => info.sender.clone(),
    };

    if role == Role::Child && rate_bps > 0 {
        return Err(ContractError::Unauthorized {});
    }

    let mut config = CONFIG.load(deps.storage)?;
    let vault_id = config.next_vault_id;
    config.next_vault_id = config.next_vault_id.saturating_add(1);
    CONFIG.save(deps.storage, &config)?;

    let policy = match withdrawal_policy {
        WithdrawalPolicyInput::Flexible {} => WithdrawalPolicy::Flexible {},
        WithdrawalPolicyInput::GoalLocked {
            target_urub,
            unlock_ts,
        } => WithdrawalPolicy::GoalLocked {
            target_urub,
            unlock_ts,
            early_withdrawal_approved: false,
        },
    };

    let vault = SavingsVault {
        vault_id,
        owner: owner_addr.clone(),
        title: title.clone(),
        goal_amount,
        withdrawal_policy: policy,
        principal: Uint128::zero(),
        accrued_unpaid: Uint128::zero(),
        unfunded_interest_urub: Uint128::zero(),
        total_interest_earned: Uint128::zero(),
        rate_bps,
        last_accrual_ts: env.block.time.seconds(),
        remainder_num: Uint256::zero(),
        accrual_seq: 0,
        closed: false,
    };
    VAULTS.save(deps.storage, vault_id, &vault)?;

    let ev = add_addr_attr(
        Event::new("vault_created").add_attribute("vault_id", vault_id.to_string()),
        "owner",
        &owner_addr,
    )
    .add_attribute("title", title)
    .add_attribute("rate_bps", rate_bps.to_string());
    Ok(Response::new().add_event(ev))
}

fn exec_update_vault_rate(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    vault_id: u64,
    rate_bps: u32,
    min_block_time: Option<u64>,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    require_fresh_block_time(&env, min_block_time)?;
    if rate_bps > MAX_RATE_BPS {
        return Err(ContractError::InvalidRate {
            rate_bps,
            max_bps: MAX_RATE_BPS,
        });
    }

    let mut config = CONFIG.load(deps.storage)?;
    let mut vault = VAULTS
        .may_load(deps.storage, vault_id)?
        .ok_or(ContractError::VaultNotFound { vault_id })?;
    if vault.closed {
        return Err(ContractError::VaultClosed { vault_id });
    }

    let outcome = checkpoint_accrual(&mut vault, &mut config, env.block.time.seconds())?;
    vault.rate_bps = rate_bps;

    VAULTS.save(deps.storage, vault_id, &vault)?;
    CONFIG.save(deps.storage, &config)?;

    let mut resp = Response::new().add_event(
        Event::new("vault_rate_updated")
            .add_attribute("vault_id", vault_id.to_string())
            .add_attribute("rate_bps", rate_bps.to_string()),
    );
    if outcome.reserve_depleted {
        resp = resp.add_event(
            Event::new("interest_reserve_depleted")
                .add_attribute("vault_id", vault_id.to_string())
                .add_attribute("unfunded_added", outcome.unfunded_added),
        );
    }
    Ok(resp)
}

fn exec_approve_early_withdrawal(
    deps: DepsMut,
    info: MessageInfo,
    vault_id: u64,
) -> Result<Response, ContractError> {
    require_parent(deps.as_ref(), &info.sender)?;
    let mut vault = VAULTS
        .may_load(deps.storage, vault_id)?
        .ok_or(ContractError::VaultNotFound { vault_id })?;
    if vault.closed {
        return Err(ContractError::VaultClosed { vault_id });
    }

    if let WithdrawalPolicy::GoalLocked {
        ref mut early_withdrawal_approved,
        ..
    } = vault.withdrawal_policy
    {
        *early_withdrawal_approved = true;
    }
    VAULTS.save(deps.storage, vault_id, &vault)?;

    Ok(Response::new().add_event(
        Event::new("early_withdrawal_approved").add_attribute("vault_id", vault_id.to_string()),
    ))
}

fn exec_deposit_to_vault(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    vault_id: u64,
    min_block_time: Option<u64>,
) -> Result<Response, ContractError> {
    require_fresh_block_time(&env, min_block_time)?;
    let mut config = CONFIG.load(deps.storage)?;
    let amount = single_coin(&info, &config.rub_denom)?;
    let mut vault = VAULTS
        .may_load(deps.storage, vault_id)?
        .ok_or(ContractError::VaultNotFound { vault_id })?;
    if vault.closed {
        return Err(ContractError::VaultClosed { vault_id });
    }
    if vault.owner != info.sender {
        require_parent(deps.as_ref(), &info.sender)?;
    }

    let outcome = checkpoint_accrual(&mut vault, &mut config, env.block.time.seconds())?;
    vault.principal = vault
        .principal
        .checked_add(amount)
        .map_err(|_| ContractError::Overflow {})?;

    VAULTS.save(deps.storage, vault_id, &vault)?;
    CONFIG.save(deps.storage, &config)?;

    let mut resp = Response::new().add_event(
        add_addr_attr(
            Event::new("vault_deposited").add_attribute("vault_id", vault_id.to_string()),
            "sender",
            &info.sender,
        )
        .add_attribute("amount", amount)
        .add_attribute("principal", vault.principal),
    );
    if outcome.reserve_depleted {
        resp = resp.add_event(
            Event::new("interest_reserve_depleted")
                .add_attribute("vault_id", vault_id.to_string())
                .add_attribute("unfunded_added", outcome.unfunded_added),
        );
    }
    Ok(resp)
}

fn exec_accrue_vault(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    vault_id: u64,
    min_block_time: Option<u64>,
) -> Result<Response, ContractError> {
    require_member(deps.as_ref(), &info.sender)?;
    require_fresh_block_time(&env, min_block_time)?;
    let mut config = CONFIG.load(deps.storage)?;
    let mut vault = VAULTS
        .may_load(deps.storage, vault_id)?
        .ok_or(ContractError::VaultNotFound { vault_id })?;
    if vault.closed {
        return Err(ContractError::VaultClosed { vault_id });
    }

    let outcome = checkpoint_accrual(&mut vault, &mut config, env.block.time.seconds())?;
    VAULTS.save(deps.storage, vault_id, &vault)?;
    CONFIG.save(deps.storage, &config)?;

    let mut resp = Response::new().add_event(
        Event::new("vault_accrued")
            .add_attribute("vault_id", vault_id.to_string())
            .add_attribute("elapsed_secs", outcome.elapsed_secs.to_string())
            .add_attribute("paid_interest", outcome.paid_from_reserve)
            .add_attribute("accrued_unpaid", vault.accrued_unpaid),
    );
    if outcome.reserve_depleted {
        resp = resp.add_event(
            Event::new("interest_reserve_depleted")
                .add_attribute("vault_id", vault_id.to_string())
                .add_attribute("unfunded_added", outcome.unfunded_added),
        );
    }
    Ok(resp)
}

fn exec_claim_interest(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    vault_id: u64,
    min_block_time: Option<u64>,
) -> Result<Response, ContractError> {
    require_fresh_block_time(&env, min_block_time)?;
    let mut config = CONFIG.load(deps.storage)?;
    let mut vault = VAULTS
        .may_load(deps.storage, vault_id)?
        .ok_or(ContractError::VaultNotFound { vault_id })?;
    if vault.closed {
        return Err(ContractError::VaultClosed { vault_id });
    }
    if vault.owner != info.sender {
        require_parent(deps.as_ref(), &info.sender)?;
    }

    let outcome = checkpoint_accrual(&mut vault, &mut config, env.block.time.seconds())?;
    let payout = vault.accrued_unpaid;
    vault.accrued_unpaid = Uint128::zero();

    VAULTS.save(deps.storage, vault_id, &vault)?;
    CONFIG.save(deps.storage, &config)?;

    let mut resp = Response::new().add_event(
        add_addr_attr(
            Event::new("interest_payout").add_attribute("vault_id", vault_id.to_string()),
            "owner",
            &vault.owner,
        )
        .add_attribute("amount", payout),
    );
    if !payout.is_zero() {
        resp = resp.add_message(BankMsg::Send {
            to_address: vault.owner.to_string(),
            amount: vec![Coin::new(payout, config.rub_denom)],
        });
    }
    if outcome.reserve_depleted {
        resp = resp.add_event(
            Event::new("interest_reserve_depleted")
                .add_attribute("vault_id", vault_id.to_string())
                .add_attribute("unfunded_added", outcome.unfunded_added),
        );
    }
    Ok(resp)
}

fn exec_capitalize_interest(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    vault_id: u64,
    min_block_time: Option<u64>,
) -> Result<Response, ContractError> {
    require_fresh_block_time(&env, min_block_time)?;
    let mut config = CONFIG.load(deps.storage)?;
    let mut vault = VAULTS
        .may_load(deps.storage, vault_id)?
        .ok_or(ContractError::VaultNotFound { vault_id })?;
    if vault.closed {
        return Err(ContractError::VaultClosed { vault_id });
    }
    if vault.owner != info.sender {
        require_parent(deps.as_ref(), &info.sender)?;
    }

    let outcome = checkpoint_accrual(&mut vault, &mut config, env.block.time.seconds())?;
    let capitalized = vault.accrued_unpaid;
    vault.principal = vault
        .principal
        .checked_add(capitalized)
        .map_err(|_| ContractError::Overflow {})?;
    vault.accrued_unpaid = Uint128::zero();

    VAULTS.save(deps.storage, vault_id, &vault)?;
    CONFIG.save(deps.storage, &config)?;

    let mut resp = Response::new().add_event(
        Event::new("interest_capitalized")
            .add_attribute("vault_id", vault_id.to_string())
            .add_attribute("capitalized_urub", capitalized)
            .add_attribute("principal", vault.principal),
    );
    if outcome.reserve_depleted {
        resp = resp.add_event(
            Event::new("interest_reserve_depleted")
                .add_attribute("vault_id", vault_id.to_string())
                .add_attribute("unfunded_added", outcome.unfunded_added),
        );
    }
    Ok(resp)
}

fn check_withdrawal_policy(vault: &SavingsVault, now_ts: u64) -> Result<(), ContractError> {
    match &vault.withdrawal_policy {
        WithdrawalPolicy::Flexible {} => Ok(()),
        WithdrawalPolicy::GoalLocked {
            target_urub,
            unlock_ts,
            early_withdrawal_approved,
        } => {
            if *early_withdrawal_approved {
                return Ok(());
            }
            let total = vault
                .principal
                .checked_add(vault.accrued_unpaid)
                .map_err(|_| ContractError::Overflow {})?;
            if total >= *target_urub || (*unlock_ts > 0 && now_ts >= *unlock_ts) {
                Ok(())
            } else {
                Err(ContractError::WithdrawalLocked {
                    target_urub: *target_urub,
                    unlock_ts: *unlock_ts,
                })
            }
        }
    }
}

fn exec_withdraw_from_vault(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    vault_id: u64,
    amount: Uint128,
    min_block_time: Option<u64>,
) -> Result<Response, ContractError> {
    require_fresh_block_time(&env, min_block_time)?;
    if amount.is_zero() {
        return Err(ContractError::ZeroAmount {});
    }

    let mut config = CONFIG.load(deps.storage)?;
    let mut vault = VAULTS
        .may_load(deps.storage, vault_id)?
        .ok_or(ContractError::VaultNotFound { vault_id })?;
    if vault.closed {
        return Err(ContractError::VaultClosed { vault_id });
    }
    if vault.owner != info.sender {
        require_parent(deps.as_ref(), &info.sender)?;
    }

    let now = env.block.time.seconds();
    let outcome = checkpoint_accrual(&mut vault, &mut config, now)?;
    check_withdrawal_policy(&vault, now)?;

    let available = vault
        .principal
        .checked_add(vault.accrued_unpaid)
        .map_err(|_| ContractError::Overflow {})?;
    if amount > available {
        return Err(ContractError::InsufficientVaultBalance {
            available,
            requested: amount,
        });
    }

    if amount <= vault.accrued_unpaid {
        vault.accrued_unpaid = vault
            .accrued_unpaid
            .checked_sub(amount)
            .map_err(|_| ContractError::Overflow {})?;
    } else {
        let from_principal = amount
            .checked_sub(vault.accrued_unpaid)
            .map_err(|_| ContractError::Overflow {})?;
        vault.accrued_unpaid = Uint128::zero();
        vault.principal = vault
            .principal
            .checked_sub(from_principal)
            .map_err(|_| ContractError::Overflow {})?;
    }

    VAULTS.save(deps.storage, vault_id, &vault)?;
    CONFIG.save(deps.storage, &config)?;

    let mut resp = Response::new()
        .add_message(BankMsg::Send {
            to_address: vault.owner.to_string(),
            amount: vec![Coin::new(amount, config.rub_denom)],
        })
        .add_event(
            add_addr_attr(
                Event::new("vault_withdrawn").add_attribute("vault_id", vault_id.to_string()),
                "owner",
                &vault.owner,
            )
            .add_attribute("amount", amount)
            .add_attribute("principal", vault.principal),
        );
    if outcome.reserve_depleted {
        resp = resp.add_event(
            Event::new("interest_reserve_depleted")
                .add_attribute("vault_id", vault_id.to_string())
                .add_attribute("unfunded_added", outcome.unfunded_added),
        );
    }
    Ok(resp)
}

fn exec_close_vault(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    vault_id: u64,
    min_block_time: Option<u64>,
) -> Result<Response, ContractError> {
    require_fresh_block_time(&env, min_block_time)?;
    let mut config = CONFIG.load(deps.storage)?;
    let mut vault = VAULTS
        .may_load(deps.storage, vault_id)?
        .ok_or(ContractError::VaultNotFound { vault_id })?;
    if vault.closed {
        return Err(ContractError::VaultClosed { vault_id });
    }
    if vault.owner != info.sender {
        require_parent(deps.as_ref(), &info.sender)?;
    }

    let now = env.block.time.seconds();
    let outcome = checkpoint_accrual(&mut vault, &mut config, now)?;
    check_withdrawal_policy(&vault, now)?;

    let payout = vault
        .principal
        .checked_add(vault.accrued_unpaid)
        .map_err(|_| ContractError::Overflow {})?;
    vault.principal = Uint128::zero();
    vault.accrued_unpaid = Uint128::zero();
    vault.closed = true;

    VAULTS.save(deps.storage, vault_id, &vault)?;
    CONFIG.save(deps.storage, &config)?;

    let mut resp = Response::new().add_event(
        add_addr_attr(
            Event::new("vault_closed").add_attribute("vault_id", vault_id.to_string()),
            "owner",
            &vault.owner,
        )
        .add_attribute("payout", payout),
    );
    if !payout.is_zero() {
        resp = resp.add_message(BankMsg::Send {
            to_address: vault.owner.to_string(),
            amount: vec![Coin::new(payout, config.rub_denom)],
        });
    }
    if outcome.reserve_depleted {
        resp = resp.add_event(
            Event::new("interest_reserve_depleted")
                .add_attribute("vault_id", vault_id.to_string())
                .add_attribute("unfunded_added", outcome.unfunded_added),
        );
    }
    Ok(resp)
}

fn exec_touch_clock(deps: DepsMut, env: Env, info: MessageInfo) -> Result<Response, ContractError> {
    let mut config = CONFIG.load(deps.storage)?;
    config.clock_pulse_seq = config.clock_pulse_seq.saturating_add(1);
    CONFIG.save(deps.storage, &config)?;

    Ok(Response::new().add_event(
        add_addr_attr(Event::new("clock_touched"), "sender", &info.sender)
            .add_attribute("clock_pulse_seq", config.clock_pulse_seq.to_string())
            .add_attribute("block_time", env.block.time.seconds().to_string()),
    ))
}

#[entry_point]
pub fn query(deps: Deps, env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Config {} => to_json_binary(&CONFIG.load(deps.storage)?),
        QueryMsg::MemberRole { address } => {
            let addr = resolve_query_addr(deps, &env, &address)?;
            let role = ROLES.may_load(deps.storage, &addr)?;
            to_json_binary(&MemberRoleResponse {
                address: addr,
                role,
            })
        }
        QueryMsg::Members {} => {
            let members: Vec<MemberEntry> = ROLES
                .range(deps.storage, None, None, Order::Ascending)
                .map(|r| {
                    let (address, role) = r?;
                    Ok(MemberEntry { address, role })
                })
                .collect::<StdResult<Vec<_>>>()?;
            to_json_binary(&MembersResponse { members })
        }
        QueryMsg::ChildPolicy { child } => {
            let addr = resolve_query_addr(deps, &env, &child)?;
            let policy = CHILD_POLICIES
                .may_load(deps.storage, &addr)?
                .unwrap_or(ChildSpendPolicy {
                    daily_limit_urub: Uint128::zero(),
                    spent_today_urub: Uint128::zero(),
                    last_spend_day: 0,
                });
            to_json_binary(&policy)
        }
        QueryMsg::Task { task_id } => to_json_binary(&TASKS.load(deps.storage, task_id)?),
        QueryMsg::Tasks { status, assignee } => {
            let filter_assignee = match assignee {
                Some(a) if !a.is_empty() => Some(resolve_query_addr(deps, &env, &a)?),
                _ => None,
            };
            let tasks: Vec<Task> = TASKS
                .range(deps.storage, None, None, Order::Ascending)
                .filter_map(|r| match r {
                    Ok((_id, t)) => {
                        if let Some(st) = status {
                            if t.status != st {
                                return None;
                            }
                        }
                        if let Some(ref a) = filter_assignee {
                            if t.assignee.as_ref() != Some(a) {
                                return None;
                            }
                        }
                        Some(Ok(t))
                    }
                    Err(e) => Some(Err(e)),
                })
                .collect::<StdResult<Vec<_>>>()?;
            to_json_binary(&TasksResponse { tasks })
        }
        QueryMsg::Vault { vault_id } => to_json_binary(&VAULTS.load(deps.storage, vault_id)?),
        QueryMsg::Vaults { owner } => {
            let filter_owner = match owner {
                Some(o) if !o.is_empty() => Some(resolve_query_addr(deps, &env, &o)?),
                _ => None,
            };
            let vaults: Vec<SavingsVault> = VAULTS
                .range(deps.storage, None, None, Order::Ascending)
                .filter_map(|r| match r {
                    Ok((_id, v)) => {
                        if let Some(ref o) = filter_owner {
                            if &v.owner != o {
                                return None;
                            }
                        }
                        Some(Ok(v))
                    }
                    Err(e) => Some(Err(e)),
                })
                .collect::<StdResult<Vec<_>>>()?;
            to_json_binary(&VaultsResponse { vaults })
        }
        QueryMsg::PreviewVault {
            vault_id,
            as_of_unix,
        } => {
            let vault = VAULTS.load(deps.storage, vault_id)?;
            let step = compute_accrual(
                vault.principal,
                vault.rate_bps,
                vault.last_accrual_ts,
                vault.remainder_num,
                as_of_unix,
            )
            .map_err(|e| cosmwasm_std::StdError::generic_err(e.to_string()))?;

            let total_accrued_unpaid = vault.accrued_unpaid + step.delta_interest;
            let total_with_interest = vault.principal + total_accrued_unpaid;

            to_json_binary(&PreviewVaultResponse {
                vault_id,
                as_of_unix,
                elapsed_secs: step.elapsed_secs,
                principal: vault.principal,
                accrued_unpaid_before: vault.accrued_unpaid,
                pending_interest: step.delta_interest,
                total_accrued_unpaid,
                unfunded_interest_urub: vault.unfunded_interest_urub,
                total_with_interest,
                new_remainder_num: step.new_remainder_num,
            })
        }
        QueryMsg::CurrencyConversion {} => {
            let config = CONFIG.load(deps.storage)?;
            let mut denoms = vec![config.rub_denom.clone(), "uusd".to_string(), "ueur".to_string()];
            for item in CONVERSION_RATES.range(deps.storage, None, None, Order::Ascending) {
                let (d, _) = item?;
                if !denoms.contains(&d) {
                    denoms.push(d);
                }
            }
            let mut currencies = Vec::with_capacity(denoms.len());
            for d in denoms {
                let rate = match CONVERSION_RATES.may_load(deps.storage, &d)? {
                    Some(r) => r,
                    None if d == config.rub_denom => ConversionRateConfig {
                        amount_per_bonus_num: config.urub_per_bonus_num,
                        bonus_den: config.bonus_den,
                        min_convert_ubonus: config.min_convert_ubonus,
                    },
                    None => ConversionRateConfig {
                        amount_per_bonus_num: 0,
                        bonus_den: 1,
                        min_convert_ubonus: Uint128::zero(),
                    },
                };
                let reserve = if d == config.rub_denom {
                    config.bonus_redemption_reserve_urub
                } else {
                    REDEMPTION_RESERVES
                        .may_load(deps.storage, &d)?
                        .unwrap_or_default()
                };
                currencies.push(CurrencyConversionEntry {
                    denom: d,
                    amount_per_bonus_num: rate.amount_per_bonus_num,
                    bonus_den: rate.bonus_den,
                    min_convert_ubonus: rate.min_convert_ubonus,
                    redemption_reserve: reserve,
                });
            }
            to_json_binary(&CurrencyConversionResponse { currencies })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cosmwasm_std::testing::{message_info, mock_dependencies, mock_env};
    use cosmwasm_std::{from_json, Timestamp};

    fn setup() -> (
        cosmwasm_std::OwnedDeps<
            cosmwasm_std::MemoryStorage,
            cosmwasm_std::testing::MockApi,
            cosmwasm_std::testing::MockQuerier,
        >,
        Addr,
        Addr,
        Env,
    ) {
        let mut deps = mock_dependencies();
        let parent = deps.api.addr_make("parent");
        let child = deps.api.addr_make("child");
        let mut env = mock_env();
        env.block.time = Timestamp::from_seconds(1_700_000_000);

        let msg = InstantiateMsg {
            rub_denom: "urub".to_string(),
            bonus_denom: "ubonus".to_string(),
            urub_per_bonus_num: 1_000,
            bonus_den: 1,
            min_convert_ubonus: Uint128::new(1),
            initial_parents: vec![parent.to_string()],
            initial_children: vec![child.to_string()],
        };
        let info = message_info(&parent, &[]);
        instantiate(deps.as_mut(), env.clone(), info, msg).unwrap();
        (deps, parent, child, env)
    }

    #[test]
    fn path_independence_7_days_downtime_exact_match() {
        let (mut deps1, parent, child, mut env1) = setup();
        let (mut deps2, parent2, child2, mut env2) = setup();

        execute(
            deps1.as_mut(),
            env1.clone(),
            message_info(&parent, &[Coin::new(100_000u128, "urub")]),
            ExecuteMsg::FundInterestReserve {},
        )
        .unwrap();
        execute(
            deps2.as_mut(),
            env2.clone(),
            message_info(&parent2, &[Coin::new(100_000u128, "urub")]),
            ExecuteMsg::FundInterestReserve {},
        )
        .unwrap();

        execute(
            deps1.as_mut(),
            env1.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateVault {
                owner: Some(child.to_string()),
                title: "На велосипед".to_string(),
                goal_amount: Some(Uint128::new(2_000_000)),
                rate_bps: 1200,
                withdrawal_policy: WithdrawalPolicyInput::Flexible {},
            },
        )
        .unwrap();
        execute(
            deps2.as_mut(),
            env2.clone(),
            message_info(&parent2, &[]),
            ExecuteMsg::CreateVault {
                owner: Some(child2.to_string()),
                title: "На велосипед".to_string(),
                goal_amount: Some(Uint128::new(2_000_000)),
                rate_bps: 1200,
                withdrawal_policy: WithdrawalPolicyInput::Flexible {},
            },
        )
        .unwrap();

        execute(
            deps1.as_mut(),
            env1.clone(),
            message_info(&child, &[Coin::new(1_000_000u128, "urub")]),
            ExecuteMsg::DepositToVault {
                vault_id: 1,
                min_block_time: None,
            },
        )
        .unwrap();
        execute(
            deps2.as_mut(),
            env2.clone(),
            message_info(&child2, &[Coin::new(1_000_000u128, "urub")]),
            ExecuteMsg::DepositToVault {
                vault_id: 1,
                min_block_time: None,
            },
        )
        .unwrap();

        let target_ts = env1.block.time.seconds() + 604_800;
        let preview: PreviewVaultResponse = from_json(
            query(
                deps1.as_ref(),
                env1.clone(),
                QueryMsg::PreviewVault {
                    vault_id: 1,
                    as_of_unix: target_ts,
                },
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(preview.pending_interest, Uint128::new(2301));
        assert_eq!(preview.new_remainder_num, Uint256::from(116_640_000_000u128));

        env1.block.time = Timestamp::from_seconds(target_ts);
        execute(
            deps1.as_mut(),
            env1.clone(),
            message_info(&child, &[]),
            ExecuteMsg::AccrueVault {
                vault_id: 1,
                min_block_time: Some(target_ts - 60),
            },
        )
        .unwrap();
        let v1: SavingsVault =
            from_json(query(deps1.as_ref(), env1.clone(), QueryMsg::Vault { vault_id: 1 }).unwrap())
                .unwrap();
        assert_eq!(v1.accrued_unpaid, Uint128::new(2301));
        assert_eq!(v1.remainder_num, Uint256::from(116_640_000_000u128));

        for _ in 0..168 {
            env2.block.time = Timestamp::from_seconds(env2.block.time.seconds() + 3600);
            execute(
                deps2.as_mut(),
                env2.clone(),
                message_info(&child2, &[]),
                ExecuteMsg::AccrueVault {
                    vault_id: 1,
                    min_block_time: None,
                },
            )
            .unwrap();
        }
        let v2: SavingsVault =
            from_json(query(deps2.as_ref(), env2.clone(), QueryMsg::Vault { vault_id: 1 }).unwrap())
                .unwrap();

        assert_eq!(v1.accrued_unpaid, v2.accrued_unpaid);
        assert_eq!(v1.remainder_num, v2.remainder_num);
        assert_eq!(v1.total_interest_earned, v2.total_interest_earned);
    }

    #[test]
    fn stale_block_time_rejected_and_touch_clock_advances_seq() {
        let (mut deps, parent, child, env) = setup();
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateVault {
                owner: Some(child.to_string()),
                title: "Test".to_string(),
                goal_amount: None,
                rate_bps: 1200,
                withdrawal_policy: WithdrawalPolicyInput::Flexible {},
            },
        )
        .unwrap();

        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::AccrueVault {
                vault_id: 1,
                min_block_time: Some(env.block.time.seconds() + 120),
            },
        )
        .unwrap_err();
        assert_eq!(
            err,
            ContractError::StaleBlockTime {
                block_time: env.block.time.seconds(),
                min_block_time: env.block.time.seconds() + 120,
            }
        );

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::TouchClock {},
        )
        .unwrap();
        let cfg: Config =
            from_json(query(deps.as_ref(), env, QueryMsg::Config {}).unwrap()).unwrap();
        assert_eq!(cfg.clock_pulse_seq, 1);
    }

    #[test]
    fn task_lifecycle_prevents_double_approve_and_child_unauthorized() {
        let (mut deps, parent, child, env) = setup();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(100u128, "ubonus")]),
            ExecuteMsg::FundBonusPool {},
        )
        .unwrap();

        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::CreateTask {
                title: "Hack".to_string(),
                description: "".to_string(),
                reward_denom: None,
                reward_amount: None,
                reward_ubonus: Some(Uint128::new(50)),
                assignee: None,
                due_ts: None,
                recurrence: TaskRecurrence::OneTime,
            },
        )
        .unwrap_err();
        assert_eq!(err, ContractError::Unauthorized {});

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateTask {
                title: "Прочитать книгу".to_string(),
                description: "3 главы".to_string(),
                reward_denom: None,
                reward_amount: None,
                reward_ubonus: Some(Uint128::new(50)),
                assignee: None,
                due_ts: None,
                recurrence: TaskRecurrence::OneTime,
            },
        )
        .unwrap();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::ClaimTask { task_id: 1 },
        )
        .unwrap();
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::SubmitTask {
                task_id: 1,
                note: Some("Готово".to_string()),
            },
        )
        .unwrap();

        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(1),
            },
        )
        .unwrap_err();
        assert_eq!(err, ContractError::Unauthorized {});

        let res = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(1),
            },
        )
        .unwrap();
        assert_eq!(res.messages.len(), 1);

        let err2 = execute(
            deps.as_mut(),
            env,
            message_info(&parent, &[]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(1),
            },
        )
        .unwrap_err();
        assert_eq!(err2, ContractError::InvalidTaskState { task_id: 1 });
    }

    #[test]
    fn bonus_conversion_with_fractional_change_and_auto_deposit() {
        let (mut deps, parent, child, env) = setup();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::SetConversionRate {
                urub_per_bonus_num: 2500,
                bonus_den: 3,
                min_convert_ubonus: Uint128::new(3),
            },
        )
        .unwrap();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(100_000u128, "urub")]),
            ExecuteMsg::FundRedemptionReserve {},
        )
        .unwrap();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateVault {
                owner: Some(child.to_string()),
                title: "Копилка".to_string(),
                goal_amount: None,
                rate_bps: 1000,
                withdrawal_policy: WithdrawalPolicyInput::Flexible {},
            },
        )
        .unwrap();

        let res = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[Coin::new(10u128, "ubonus")]),
            ExecuteMsg::ConvertBonus {
                target_denom: None,
                auto_deposit_vault_id: Some(1),
                min_block_time: None,
            },
        )
        .unwrap();
        assert_eq!(res.messages.len(), 2);

        let v: SavingsVault =
            from_json(query(deps.as_ref(), env, QueryMsg::Vault { vault_id: 1 }).unwrap()).unwrap();
        assert_eq!(v.principal, Uint128::new(7500));
    }

    #[test]
    fn child_daily_spend_limit_and_goal_locked_vault() {
        let (mut deps, parent, child, env) = setup();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::SetChildSpendPolicy {
                child: child.to_string(),
                daily_limit_urub: Uint128::new(5000),
            },
        )
        .unwrap();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[Coin::new(3000u128, "urub")]),
            ExecuteMsg::RecordExpense {
                memo: Some("Мороженое".to_string()),
            },
        )
        .unwrap();

        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[Coin::new(3000u128, "urub")]),
            ExecuteMsg::RecordExpense { memo: None },
        )
        .unwrap_err();
        assert!(matches!(err, ContractError::SpendLimitExceeded { .. }));

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateVault {
                owner: Some(child.to_string()),
                title: "Велосипед".to_string(),
                goal_amount: Some(Uint128::new(100_000)),
                rate_bps: 1200,
                withdrawal_policy: WithdrawalPolicyInput::GoalLocked {
                    target_urub: Uint128::new(100_000),
                    unlock_ts: env.block.time.seconds() + 86_400 * 30,
                },
            },
        )
        .unwrap();
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[Coin::new(10_000u128, "urub")]),
            ExecuteMsg::DepositToVault {
                vault_id: 1,
                min_block_time: None,
            },
        )
        .unwrap();
        let err_lock = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::WithdrawFromVault {
                vault_id: 1,
                amount: Uint128::new(5_000),
                min_block_time: None,
            },
        )
        .unwrap_err();
        assert!(matches!(err_lock, ContractError::WithdrawalLocked { .. }));

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::ApproveEarlyWithdrawal { vault_id: 1 },
        )
        .unwrap();
        execute(
            deps.as_mut(),
            env,
            message_info(&child, &[]),
            ExecuteMsg::WithdrawFromVault {
                vault_id: 1,
                amount: Uint128::new(5_000),
                min_block_time: None,
            },
        )
        .unwrap();
    }

    #[test]
    fn test_closed_vault_unfunded_interest_paid_directly_to_owner() {
        let (mut deps, parent, child, mut env) = setup();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateVault {
                owner: Some(child.to_string()),
                title: "Закрытая с долгом".to_string(),
                goal_amount: None,
                rate_bps: 1200,
                withdrawal_policy: WithdrawalPolicyInput::Flexible {},
            },
        )
        .unwrap();

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[Coin::new(1_000_000u128, "urub")]),
            ExecuteMsg::DepositToVault {
                vault_id: 1,
                min_block_time: None,
            },
        )
        .unwrap();

        // Advance 7 days with 0 interest reserve -> 2301 urub goes to unfunded_interest_urub.
        env.block.time = env.block.time.plus_seconds(7 * 86_400);
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::CloseVault {
                vault_id: 1,
                min_block_time: None,
            },
        )
        .unwrap();

        let closed_v: SavingsVault =
            from_json(query(deps.as_ref(), env.clone(), QueryMsg::Vault { vault_id: 1 }).unwrap())
                .unwrap();
        assert!(closed_v.closed);
        assert_eq!(closed_v.unfunded_interest_urub, Uint128::new(2301));
        assert_eq!(closed_v.accrued_unpaid, Uint128::zero());

        // Funding the interest reserve must pay the closed vault's debt directly to owner.
        let res = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(5_000u128, "urub")]),
            ExecuteMsg::FundInterestReserve {},
        )
        .unwrap();
        assert_eq!(res.messages.len(), 1);
        assert_eq!(
            res.messages[0].msg,
            cosmwasm_std::CosmosMsg::Bank(BankMsg::Send {
                to_address: child.to_string(),
                amount: vec![Coin::new(2301u128, "urub")],
            })
        );

        let settled_v: SavingsVault =
            from_json(query(deps.as_ref(), env.clone(), QueryMsg::Vault { vault_id: 1 }).unwrap())
                .unwrap();
        assert_eq!(settled_v.unfunded_interest_urub, Uint128::zero());
        assert_eq!(settled_v.accrued_unpaid, Uint128::zero());

        let cfg: Config =
            from_json(query(deps.as_ref(), env, QueryMsg::Config {}).unwrap()).unwrap();
        assert_eq!(cfg.interest_reserve_urub, Uint128::new(2699));
    }

    #[test]
    fn test_award_bonus_multicurrency_rate_convert_and_expense() {
        let (mut deps, parent, child, env) = setup();

        // Fund bonus pool
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(500u128, "ubonus")]),
            ExecuteMsg::FundBonusPool {},
        )
        .unwrap();

        // Direct bonus award with reason
        let award_res = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::AwardBonus {
                child: child.to_string(),
                amount_ubonus: Uint128::new(25),
                reason: "Мытьё посуды".to_string(),
            },
        )
        .unwrap();
        assert_eq!(award_res.messages.len(), 1);
        assert!(award_res.events.iter().any(|e| {
            e.ty == "bonus_awarded"
                && e.attributes
                    .iter()
                    .any(|a| a.key == "reason" && a.value == "Мытьё посуды")
        }));

        // Set USD conversion rate: 1 ubonus = 100 uusd ($1.00), min 1
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::SetCurrencyConversionRate {
                denom: "uusd".to_string(),
                amount_per_bonus_num: 100,
                bonus_den: 1,
                min_convert_ubonus: Uint128::new(1),
            },
        )
        .unwrap();

        // Fund USD redemption reserve
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(5_000u128, "uusd")]),
            ExecuteMsg::FundRedemptionReserve {},
        )
        .unwrap();

        // Convert 10 ubonus -> 1000 uusd ($10.00)
        let conv_res = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[Coin::new(10u128, "ubonus")]),
            ExecuteMsg::ConvertBonus {
                target_denom: Some("uusd".to_string()),
                auto_deposit_vault_id: None,
                min_block_time: None,
            },
        )
        .unwrap();
        assert_eq!(conv_res.messages.len(), 2);
        assert_eq!(
            conv_res.messages[1].msg,
            cosmwasm_std::CosmosMsg::Bank(BankMsg::Send {
                to_address: child.to_string(),
                amount: vec![Coin::new(1000u128, "uusd")],
            })
        );

        let rates: CurrencyConversionResponse =
            from_json(query(deps.as_ref(), env.clone(), QueryMsg::CurrencyConversion {}).unwrap())
                .unwrap();
        let usd = rates.currencies.iter().find(|c| c.denom == "uusd").unwrap();
        assert_eq!(usd.amount_per_bonus_num, 100);
        assert_eq!(usd.redemption_reserve, Uint128::new(4000));

        // Multicurrency expense in uusd
        let exp_res = execute(
            deps.as_mut(),
            env,
            message_info(&child, &[Coin::new(250u128, "uusd")]),
            ExecuteMsg::RecordExpense {
                memo: Some("Книга".to_string()),
            },
        )
        .unwrap();
        assert_eq!(
            exp_res.messages[0].msg,
            cosmwasm_std::CosmosMsg::Bank(BankMsg::Burn {
                amount: vec![Coin::new(250u128, "uusd")],
            })
        );
    }

    #[test]
    fn task_currency_rewards_validation_and_payout() {
        let (mut deps, parent, child, env) = setup();

        // Technical ufct denom must be rejected.
        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateTask {
                title: "Bad denom".to_string(),
                description: "".to_string(),
                reward_denom: Some("ufct".to_string()),
                reward_amount: Some(Uint128::new(100)),
                reward_ubonus: None,
                assignee: Some(child.to_string()),
                due_ts: None,
                recurrence: TaskRecurrence::OneTime,
            },
        )
        .unwrap_err();
        assert_eq!(
            err,
            ContractError::InvalidRewardDenom {
                denom: "ufct".to_string()
            }
        );

        // Assigning to parent must be rejected.
        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateTask {
                title: "Wrong assignee".to_string(),
                description: "".to_string(),
                reward_denom: Some("uusd".to_string()),
                reward_amount: Some(Uint128::new(500)),
                reward_ubonus: None,
                assignee: Some(parent.to_string()),
                due_ts: None,
                recurrence: TaskRecurrence::OneTime,
            },
        )
        .unwrap_err();
        assert_eq!(
            err,
            ContractError::InvalidAssigneeRole {
                address: parent.to_string()
            }
        );

        // Create USD task for child.
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateTask {
                title: "Помыть посуду".to_string(),
                description: "Вечером после ужина".to_string(),
                reward_denom: Some("uusd".to_string()),
                reward_amount: Some(Uint128::new(500)),
                reward_ubonus: None,
                assignee: Some(child.to_string()),
                due_ts: None,
                recurrence: TaskRecurrence::OneTime,
            },
        )
        .unwrap();

        let created: Task =
            from_json(query(deps.as_ref(), env.clone(), QueryMsg::Task { task_id: 1 }).unwrap())
                .unwrap();
        assert_eq!(created.reward_denom, "uusd");
        assert_eq!(created.reward_amount, Uint128::new(500));
        assert_eq!(created.reward_ubonus, Uint128::zero());
        assert_eq!(created.round, 1);

        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::SubmitTask {
                task_id: 1,
                note: Some("Всё чисто!".to_string()),
            },
        )
        .unwrap();

        // Approving without funds fails.
        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(1),
            },
        )
        .unwrap_err();
        assert_eq!(
            err,
            ContractError::InvalidFunds {
                expected: "uusd".to_string()
            }
        );

        // Approving with wrong amount fails.
        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(400u128, "uusd")]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(1),
            },
        )
        .unwrap_err();
        assert_eq!(
            err,
            ContractError::InvalidRewardAmount {
                expected: Uint128::new(500),
                actual: Uint128::new(400)
            }
        );

        // Approving with exact funds succeeds and forwards to child.
        let res = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(500u128, "uusd")]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(1),
            },
        )
        .unwrap();
        assert_eq!(res.messages.len(), 1);
        assert_eq!(
            res.messages[0].msg,
            cosmwasm_std::CosmosMsg::Bank(BankMsg::Send {
                to_address: child.to_string(),
                amount: vec![Coin::new(500u128, "uusd")],
            })
        );
        let ev = res.events.iter().find(|e| e.ty == "task_approved").unwrap();
        assert!(ev.attributes.iter().any(|a| a.key == "title" && a.value == "Помыть посуду"));
        assert!(ev.attributes.iter().any(|a| a.key == "reward_denom" && a.value == "uusd"));
        assert!(ev.attributes.iter().any(|a| a.key == "reward_amount" && a.value == "500"));
        assert!(ev.attributes.iter().any(|a| a.key == "approver" && a.value == parent.to_string()));
    }

    #[test]
    fn task_claim_race_reject_reason_and_recurrence() {
        let (mut deps, parent, child, mut env) = setup();
        let child2 = deps.api.addr_make("child2");
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::RegisterMember {
                address: child2.to_string(),
                role: Role::Child,
            },
        )
        .unwrap();
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(200u128, "ubonus")]),
            ExecuteMsg::FundBonusPool {},
        )
        .unwrap();

        // Open repeatable bonus task with daily due_ts.
        let initial_due = env.block.time.seconds() + 3600;
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateTask {
                title: "Заправить кровать".to_string(),
                description: "Каждое утро".to_string(),
                reward_denom: Some("ubonus".to_string()),
                reward_amount: Some(Uint128::new(10)),
                reward_ubonus: None,
                assignee: None,
                due_ts: Some(initial_due),
                recurrence: TaskRecurrence::Daily,
            },
        )
        .unwrap();

        // First child claims; second child gets TaskAlreadyClaimed.
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::ClaimTask { task_id: 1 },
        )
        .unwrap();
        let race_err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child2, &[]),
            ExecuteMsg::ClaimTask { task_id: 1 },
        )
        .unwrap_err();
        assert_eq!(race_err, ContractError::TaskAlreadyClaimed { task_id: 1 });

        // Child submits.
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::SubmitTask {
                task_id: 1,
                note: Some("Сделал".to_string()),
            },
        )
        .unwrap();

        // Reject with empty reason fails.
        let empty_err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::RejectTask {
                task_id: 1,
                reason: Some("   ".to_string()),
            },
        )
        .unwrap_err();
        assert_eq!(empty_err, ContractError::EmptyReason {});

        // Reject with reason moves back to InProgress and keeps assignee.
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::RejectTask {
                task_id: 1,
                reason: Some("Поправь подушку".to_string()),
            },
        )
        .unwrap();
        let rejected: Task =
            from_json(query(deps.as_ref(), env.clone(), QueryMsg::Task { task_id: 1 }).unwrap())
                .unwrap();
        assert_eq!(rejected.status, TaskStatus::InProgress);
        assert_eq!(rejected.reject_reason, Some("Поправь подушку".to_string()));
        assert_eq!(rejected.assignee, Some(child.clone()));

        // Resubmit and approve with wrong expected_round -> rejected.
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::SubmitTask {
                task_id: 1,
                note: Some("Поправил!".to_string()),
            },
        )
        .unwrap();
        let bad_round = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(2),
            },
        )
        .unwrap_err();
        assert_eq!(
            bad_round,
            ContractError::InvalidTaskRound {
                task_id: 1,
                expected: 2,
                actual: 1
            }
        );

        // Bonus approve with accidental funds must fail.
        let unexp = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(10u128, "ubonus")]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(1),
            },
        )
        .unwrap_err();
        assert_eq!(unexp, ContractError::UnexpectedFunds {});

        // Approve round 1 -> task reopens as Open (since fixed_assignee is None) with shifted due_ts.
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::ApproveTask {
                task_id: 1,
                expected_round: Some(1),
            },
        )
        .unwrap();
        let reopened: Task =
            from_json(query(deps.as_ref(), env.clone(), QueryMsg::Task { task_id: 1 }).unwrap())
                .unwrap();
        assert_eq!(reopened.status, TaskStatus::Open);
        assert_eq!(reopened.assignee, None);
        assert_eq!(reopened.completed_count, 1);
        assert_eq!(reopened.round, 2);
        assert_eq!(reopened.submission_note, None);
        assert_eq!(reopened.reject_reason, None);
        assert_eq!(reopened.due_ts, Some(initial_due + SECONDS_PER_DAY));

        // Weekly task with fixed_assignee reopens directly to InProgress for the same child.
        let weekly_due = env.block.time.seconds() + 1000;
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateTask {
                title: "Уборка по субботам".to_string(),
                description: "Пылесос".to_string(),
                reward_denom: Some("ueur".to_string()),
                reward_amount: Some(Uint128::new(300)),
                reward_ubonus: None,
                assignee: Some(child.to_string()),
                due_ts: Some(weekly_due),
                recurrence: TaskRecurrence::Weekly,
            },
        )
        .unwrap();
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::SubmitTask {
                task_id: 2,
                note: Some("Чисто".to_string()),
            },
        )
        .unwrap();
        env.block.time = Timestamp::from_seconds(weekly_due + 10);
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[Coin::new(300u128, "ueur")]),
            ExecuteMsg::ApproveTask {
                task_id: 2,
                expected_round: Some(1),
            },
        )
        .unwrap();
        let w_reopened: Task =
            from_json(query(deps.as_ref(), env.clone(), QueryMsg::Task { task_id: 2 }).unwrap())
                .unwrap();
        assert_eq!(w_reopened.status, TaskStatus::InProgress);
        assert_eq!(w_reopened.assignee, Some(child.clone()));
        assert_eq!(w_reopened.round, 2);
        assert_eq!(w_reopened.due_ts, Some(weekly_due + SECONDS_PER_WEEK));

        // Severely overdue due_ts (500 days behind now) shifts in O(1) to the first slot strictly > now.
        let old_due = env.block.time.seconds();
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateTask {
                title: "Давно просроченная ежедневная".to_string(),
                description: "O(1) shift".to_string(),
                reward_denom: Some("ubonus".to_string()),
                reward_amount: Some(Uint128::new(5)),
                reward_ubonus: None,
                assignee: Some(child.to_string()),
                due_ts: Some(old_due),
                recurrence: TaskRecurrence::Daily,
            },
        )
        .unwrap();
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&child, &[]),
            ExecuteMsg::SubmitTask {
                task_id: 3,
                note: Some("Готово".to_string()),
            },
        )
        .unwrap();
        let jump_now = old_due + 500 * SECONDS_PER_DAY + 123;
        env.block.time = Timestamp::from_seconds(jump_now);
        execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::ApproveTask {
                task_id: 3,
                expected_round: Some(1),
            },
        )
        .unwrap();
        let overdue_reopened: Task =
            from_json(query(deps.as_ref(), env, QueryMsg::Task { task_id: 3 }).unwrap()).unwrap();
        assert_eq!(
            overdue_reopened.due_ts,
            Some(old_due + 501 * SECONDS_PER_DAY)
        );
    }

    #[test]
    fn legacy_create_and_approve_json_compat() {
        let msg: ExecuteMsg = from_json(
            br#"{"create_task":{"title":"Legacy","description":"d","reward_ubonus":"50","assignee":null,"due_ts":null}}"#,
        )
        .unwrap();
        match msg {
            ExecuteMsg::CreateTask {
                reward_denom,
                reward_amount,
                reward_ubonus,
                recurrence,
                ..
            } => {
                assert_eq!(reward_denom, None);
                assert_eq!(reward_amount, None);
                assert_eq!(reward_ubonus, Some(Uint128::new(50)));
                assert_eq!(recurrence, TaskRecurrence::OneTime);
            }
            _ => panic!("unexpected variant"),
        }
        let app: ExecuteMsg = from_json(br#"{"approve_task":{"task_id":7}}"#).unwrap();
        assert_eq!(
            app,
            ExecuteMsg::ApproveTask {
                task_id: 7,
                expected_round: None
            }
        );
    }

    #[test]
    fn eip55_address_inputs_and_hex_event_attributes() {
        use crate::addr_hex::eip55_to_bech32;
        use cosmwasm_std::testing::MockApi;

        let mut deps = mock_dependencies();
        deps.api = MockApi::default().with_prefix("fbank");

        let parent_hex = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
        let child_hex = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
        let parent_b32 = eip55_to_bech32(parent_hex, "fbank").unwrap();
        let child_b32 = eip55_to_bech32(child_hex, "fbank").unwrap();
        let parent = Addr::unchecked(parent_b32.clone());
        let child = Addr::unchecked(child_b32.clone());

        let mut env = mock_env();
        env.block.time = Timestamp::from_seconds(1_700_000_000);

        // Instantiate accepting 0x... (EIP-55) in initial_children and emitting admin_hex
        let init_resp = instantiate(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            InstantiateMsg {
                rub_denom: "urub".to_string(),
                bonus_denom: "ubonus".to_string(),
                urub_per_bonus_num: 1_000,
                bonus_den: 1,
                min_convert_ubonus: Uint128::new(1),
                initial_parents: vec![parent_hex.to_string()],
                initial_children: vec![child_hex.to_string()],
            },
        )
        .unwrap();
        assert!(init_resp
            .attributes
            .iter()
            .any(|a| a.key == "admin_hex" && a.value == parent_hex));

        // Reject invalid EIP-55 checksum and uppercase 0X
        let bad_checksum = "0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
        let err = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::RegisterMember {
                address: bad_checksum.to_string(),
                role: Role::Child,
            },
        )
        .unwrap_err();
        assert!(matches!(err, ContractError::InvalidAddress { .. }));

        // RegisterMember with valid 0x... emits address + address_hex
        let reg_resp = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::RegisterMember {
                address: child_hex.to_string(),
                role: Role::Child,
            },
        )
        .unwrap();
        let reg_ev = &reg_resp.events[0];
        assert_eq!(reg_ev.ty, "member_registered");
        assert!(reg_ev
            .attributes
            .iter()
            .any(|a| a.key == "address" && a.value == child_b32));
        assert!(reg_ev
            .attributes
            .iter()
            .any(|a| a.key == "address_hex" && a.value == child_hex));

        // SetChildSpendPolicy with 0x... emits child_hex
        let pol_resp = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::SetChildSpendPolicy {
                child: child_hex.to_string(),
                daily_limit_urub: Uint128::new(50_000),
            },
        )
        .unwrap();
        assert!(pol_resp.events[0]
            .attributes
            .iter()
            .any(|a| a.key == "child_hex" && a.value == child_hex));

        // CreateTask with 0x... assignee emits creator_hex and assignee_hex
        let task_resp = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateTask {
                title: "Убрать комнату".to_string(),
                description: "Тест 0x".to_string(),
                reward_denom: Some("ubonus".to_string()),
                reward_amount: Some(Uint128::new(10)),
                reward_ubonus: None,
                assignee: Some(child_hex.to_string()),
                due_ts: None,
                recurrence: TaskRecurrence::OneTime,
            },
        )
        .unwrap();
        assert!(task_resp.events[0]
            .attributes
            .iter()
            .any(|a| a.key == "creator_hex" && a.value == parent_hex));
        assert!(task_resp.events[0]
            .attributes
            .iter()
            .any(|a| a.key == "assignee_hex" && a.value == child_hex));

        // CreateVault with 0x... owner emits owner_hex
        let vault_resp = execute(
            deps.as_mut(),
            env.clone(),
            message_info(&parent, &[]),
            ExecuteMsg::CreateVault {
                owner: Some(child_hex.to_string()),
                title: "Велосипед".to_string(),
                goal_amount: Some(Uint128::new(100_000)),
                rate_bps: 500,
                withdrawal_policy: WithdrawalPolicyInput::Flexible {},
            },
        )
        .unwrap();
        assert!(vault_resp.events[0]
            .attributes
            .iter()
            .any(|a| a.key == "owner_hex" && a.value == child_hex));

        // QueryMsg endpoints accept 0x...
        let role_res: MemberRoleResponse = from_json(
            query(
                deps.as_ref(),
                env.clone(),
                QueryMsg::MemberRole {
                    address: child_hex.to_string(),
                },
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(role_res.address, child);
        assert_eq!(role_res.role, Some(Role::Child));

        let tasks_res: TasksResponse = from_json(
            query(
                deps.as_ref(),
                env.clone(),
                QueryMsg::Tasks {
                    status: None,
                    assignee: Some(child_hex.to_string()),
                },
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(tasks_res.tasks.len(), 1);

        let vaults_res: VaultsResponse = from_json(
            query(
                deps.as_ref(),
                env,
                QueryMsg::Vaults {
                    owner: Some(child_hex.to_string()),
                },
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(vaults_res.vaults.len(), 1);
    }
}
