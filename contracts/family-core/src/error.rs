use cosmwasm_std::{StdError, Uint128};
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),

    #[error("Unauthorized")]
    Unauthorized {},

    #[error("Stale block time: block_time={block_time} < min_block_time={min_block_time}")]
    StaleBlockTime { block_time: u64, min_block_time: u64 },

    #[error("Invalid funds: expected single coin with denom {expected}")]
    InvalidFunds { expected: String },

    #[error("Amount must be positive")]
    ZeroAmount {},

    #[error("Invalid rate: {rate_bps} bps exceeds maximum {max_bps}")]
    InvalidRate { rate_bps: u32, max_bps: u32 },

    #[error("Invalid conversion rate parameters")]
    InvalidConversionRate {},

    #[error("Conversion amount {amount} is below minimum {min_amount}")]
    BelowMinConversion { amount: Uint128, min_amount: Uint128 },

    #[error("Insufficient bonus emission pool: available={available}, required={required}")]
    InsufficientBonusPool { available: Uint128, required: Uint128 },

    #[error("Insufficient bonus redemption reserve: available={available}, required={required}")]
    InsufficientRedemptionReserve { available: Uint128, required: Uint128 },

    #[error("Task {task_id} not found")]
    TaskNotFound { task_id: u64 },

    #[error("Task {task_id} already claimed")]
    TaskAlreadyClaimed { task_id: u64 },

    #[error("Invalid task state transition for task {task_id}")]
    InvalidTaskState { task_id: u64 },

    #[error("Invalid reward denom: {denom}")]
    InvalidRewardDenom { denom: String },

    #[error("Unexpected funds attached")]
    UnexpectedFunds {},

    #[error("Invalid reward amount: expected {expected}, actual {actual}")]
    InvalidRewardAmount { expected: Uint128, actual: Uint128 },

    #[error("Invalid task round for task {task_id}: expected {expected}, actual {actual}")]
    InvalidTaskRound {
        task_id: u64,
        expected: u64,
        actual: u64,
    },

    #[error("Task assignee {address} must have role Child")]
    InvalidAssigneeRole { address: String },

    #[error("Vault {vault_id} not found")]
    VaultNotFound { vault_id: u64 },

    #[error("Vault {vault_id} is closed")]
    VaultClosed { vault_id: u64 },

    #[error("Withdrawal locked until target {target_urub} or unlock_ts {unlock_ts}")]
    WithdrawalLocked { target_urub: Uint128, unlock_ts: u64 },

    #[error("Insufficient vault balance: available={available}, requested={requested}")]
    InsufficientVaultBalance { available: Uint128, requested: Uint128 },

    #[error("Daily spend limit exceeded: limit={limit}, spent={spent}, requested={requested}")]
    SpendLimitExceeded {
        limit: Uint128,
        spent: Uint128,
        requested: Uint128,
    },

    #[error("Arithmetic overflow")]
    Overflow {},

    #[error("Unsupported currency denom: {denom}")]
    UnsupportedDenom { denom: String },

    #[error("Reason must not be empty")]
    EmptyReason {},

    #[error("Auto-deposit to vault is only supported for {rub_denom}")]
    VaultCurrencyMismatch { rub_denom: String },

    #[error("Invalid address {address}: {reason}")]
    InvalidAddress { address: String, reason: String },
}
