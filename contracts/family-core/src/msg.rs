use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::{Addr, Uint128, Uint256};

#[allow(unused_imports)]
use crate::state::{ChildSpendPolicy, Config, Role, SavingsVault, Task, TaskRecurrence, TaskStatus};

#[cw_serde]
pub struct InstantiateMsg {
    pub rub_denom: String,
    pub bonus_denom: String,
    pub urub_per_bonus_num: u128,
    pub bonus_den: u128,
    pub min_convert_ubonus: Uint128,
    #[serde(default)]
    pub initial_parents: Vec<String>,
    #[serde(default)]
    pub initial_children: Vec<String>,
}

#[cw_serde]
pub enum WithdrawalPolicyInput {
    Flexible {},
    GoalLocked {
        target_urub: Uint128,
        unlock_ts: u64,
    },
}

#[cw_serde]
pub enum ExecuteMsg {
    RegisterMember {
        address: String,
        role: Role,
    },
    UpdateMemberRole {
        address: String,
        role: Role,
    },
    SetChildSpendPolicy {
        child: String,
        daily_limit_urub: Uint128,
    },
    SetConversionRate {
        urub_per_bonus_num: u128,
        bonus_den: u128,
        min_convert_ubonus: Uint128,
    },
    SetCurrencyConversionRate {
        denom: String,
        amount_per_bonus_num: u128,
        bonus_den: u128,
        min_convert_ubonus: Uint128,
    },
    AwardBonus {
        child: String,
        amount_ubonus: Uint128,
        reason: String,
    },
    FundInterestReserve {},
    FundRedemptionReserve {},
    FundBonusPool {},
    RecordExpense {
        memo: Option<String>,
    },
    CreateTask {
        title: String,
        description: String,
        #[serde(default)]
        reward_denom: Option<String>,
        #[serde(default)]
        reward_amount: Option<Uint128>,
        #[serde(default)]
        reward_ubonus: Option<Uint128>,
        assignee: Option<String>,
        due_ts: Option<u64>,
        #[serde(default)]
        recurrence: TaskRecurrence,
    },
    ClaimTask {
        task_id: u64,
    },
    SubmitTask {
        task_id: u64,
        note: Option<String>,
    },
    ApproveTask {
        task_id: u64,
        #[serde(default)]
        expected_round: Option<u64>,
    },
    RejectTask {
        task_id: u64,
        reason: Option<String>,
    },
    CancelTask {
        task_id: u64,
    },
    ConvertBonus {
        #[serde(default)]
        target_denom: Option<String>,
        auto_deposit_vault_id: Option<u64>,
        min_block_time: Option<u64>,
    },
    CreateVault {
        owner: Option<String>,
        title: String,
        goal_amount: Option<Uint128>,
        rate_bps: u32,
        withdrawal_policy: WithdrawalPolicyInput,
    },
    UpdateVaultRate {
        vault_id: u64,
        rate_bps: u32,
        min_block_time: Option<u64>,
    },
    ApproveEarlyWithdrawal {
        vault_id: u64,
    },
    DepositToVault {
        vault_id: u64,
        min_block_time: Option<u64>,
    },
    AccrueVault {
        vault_id: u64,
        min_block_time: Option<u64>,
    },
    ClaimInterest {
        vault_id: u64,
        min_block_time: Option<u64>,
    },
    CapitalizeInterest {
        vault_id: u64,
        min_block_time: Option<u64>,
    },
    WithdrawFromVault {
        vault_id: u64,
        amount: Uint128,
        min_block_time: Option<u64>,
    },
    CloseVault {
        vault_id: u64,
        min_block_time: Option<u64>,
    },
    TouchClock {},
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(Config)]
    Config {},

    #[returns(MemberRoleResponse)]
    MemberRole { address: String },

    #[returns(MembersResponse)]
    Members {},

    #[returns(ChildSpendPolicy)]
    ChildPolicy { child: String },

    #[returns(Task)]
    Task { task_id: u64 },

    #[returns(TasksResponse)]
    Tasks {
        status: Option<TaskStatus>,
        assignee: Option<String>,
    },

    #[returns(SavingsVault)]
    Vault { vault_id: u64 },

    #[returns(VaultsResponse)]
    Vaults { owner: Option<String> },

    #[returns(PreviewVaultResponse)]
    PreviewVault { vault_id: u64, as_of_unix: u64 },

    #[returns(CurrencyConversionResponse)]
    CurrencyConversion {},
}

#[cw_serde]
pub struct MemberRoleResponse {
    pub address: Addr,
    pub role: Option<Role>,
}

#[cw_serde]
pub struct MemberEntry {
    pub address: Addr,
    pub role: Role,
}

#[cw_serde]
pub struct MembersResponse {
    pub members: Vec<MemberEntry>,
}

#[cw_serde]
pub struct TasksResponse {
    pub tasks: Vec<Task>,
}

#[cw_serde]
pub struct VaultsResponse {
    pub vaults: Vec<SavingsVault>,
}

#[cw_serde]
pub struct PreviewVaultResponse {
    pub vault_id: u64,
    pub as_of_unix: u64,
    pub elapsed_secs: u64,
    pub principal: Uint128,
    pub accrued_unpaid_before: Uint128,
    pub pending_interest: Uint128,
    pub total_accrued_unpaid: Uint128,
    pub unfunded_interest_urub: Uint128,
    pub total_with_interest: Uint128,
    pub new_remainder_num: Uint256,
}

#[cw_serde]
pub struct CurrencyConversionEntry {
    pub denom: String,
    pub amount_per_bonus_num: u128,
    pub bonus_den: u128,
    pub min_convert_ubonus: Uint128,
    pub redemption_reserve: Uint128,
}

#[cw_serde]
pub struct CurrencyConversionResponse {
    pub currencies: Vec<CurrencyConversionEntry>,
}
