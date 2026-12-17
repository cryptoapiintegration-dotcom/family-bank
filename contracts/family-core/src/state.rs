use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Uint128, Uint256};
use cw_storage_plus::{Item, Map};

pub const MAX_RATE_BPS: u32 = 100_000;

#[cw_serde]
#[derive(Copy)]
pub enum Role {
    Parent,
    Child,
}

#[cw_serde]
pub struct Config {
    pub admin: Addr,
    pub rub_denom: String,
    pub bonus_denom: String,
    pub urub_per_bonus_num: u128,
    pub bonus_den: u128,
    pub min_convert_ubonus: Uint128,
    pub interest_reserve_urub: Uint128,
    pub bonus_redemption_reserve_urub: Uint128,
    pub bonus_emission_pool_ubonus: Uint128,
    pub clock_pulse_seq: u64,
    pub next_task_id: u64,
    pub next_vault_id: u64,
}

#[cw_serde]
pub struct ChildSpendPolicy {
    pub daily_limit_urub: Uint128,
    pub spent_today_urub: Uint128,
    pub last_spend_day: u64,
}

#[cw_serde]
#[derive(Copy)]
pub enum TaskStatus {
    Open,
    InProgress,
    Submitted,
    Approved,
    Cancelled,
}

#[cw_serde]
#[derive(Copy, Default)]
pub enum TaskRecurrence {
    #[default]
    OneTime,
    Daily,
    Weekly,
    Repeatable,
}

#[cw_serde]
pub struct Task {
    pub task_id: u64,
    pub title: String,
    pub description: String,
    pub reward_denom: String,
    pub reward_amount: Uint128,
    pub reward_ubonus: Uint128,
    pub recurrence: TaskRecurrence,
    pub creator: Addr,
    pub fixed_assignee: Option<Addr>,
    pub assignee: Option<Addr>,
    pub status: TaskStatus,
    pub due_ts: Option<u64>,
    pub submission_note: Option<String>,
    pub reject_reason: Option<String>,
    pub completed_count: u64,
    pub round: u64,
    pub last_approved_ts: Option<u64>,
    pub created_ts: u64,
    pub updated_ts: u64,
}

#[cw_serde]
pub enum WithdrawalPolicy {
    Flexible {},
    GoalLocked {
        target_urub: Uint128,
        unlock_ts: u64,
        early_withdrawal_approved: bool,
    },
}

#[cw_serde]
pub struct SavingsVault {
    pub vault_id: u64,
    pub owner: Addr,
    pub title: String,
    pub goal_amount: Option<Uint128>,
    pub withdrawal_policy: WithdrawalPolicy,
    pub principal: Uint128,
    pub accrued_unpaid: Uint128,
    pub unfunded_interest_urub: Uint128,
    pub total_interest_earned: Uint128,
    pub rate_bps: u32,
    pub last_accrual_ts: u64,
    pub remainder_num: Uint256,
    pub accrual_seq: u64,
    pub closed: bool,
}

#[cw_serde]
pub struct ConversionRateConfig {
    pub amount_per_bonus_num: u128,
    pub bonus_den: u128,
    pub min_convert_ubonus: Uint128,
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const ROLES: Map<&Addr, Role> = Map::new("roles");
pub const CHILD_POLICIES: Map<&Addr, ChildSpendPolicy> = Map::new("child_policies");
pub const TASKS: Map<u64, Task> = Map::new("tasks");
pub const VAULTS: Map<u64, SavingsVault> = Map::new("vaults");
pub const CONVERSION_RATES: Map<&str, ConversionRateConfig> = Map::new("conversion_rates");
pub const REDEMPTION_RESERVES: Map<&str, Uint128> = Map::new("redemption_reserves");
