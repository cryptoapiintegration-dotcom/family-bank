use cosmwasm_schema::cw_serde;
use cosmwasm_std::{
    StdError,
    entry_point, from_json, to_json_binary, Addr, BalanceResponse, BankMsg, BankQuery, Binary,
    Coin, Deps, DepsMut, Env, MessageInfo, QueryRequest, Response, StdResult, Uint256,
};

#[cw_serde]
pub struct InstantiateMsg {}

#[cw_serde]
pub enum ExecuteMsg {
    Echo { amount: Uint256 },
    SendBank { to: String, denom: String, amount: Uint256 },
    BurnBank { denom: String, amount: Uint256 },
    /// Sums the attached funds, stores the sum and returns it as an attribute.
    Funds {},
}

#[cw_serde]
pub enum QueryMsg {
    Balance { addr: String, denom: String },
    Stored {},
}

#[cw_serde]
pub struct AmountResponse {
    pub amount: Uint256,
}

/// Builds a Coin from a Uint256. With cosmwasm-std 2.x Coin.amount is Uint128, so values
/// above u128::MAX are rejected here; with cosmwasm-std 3.x Coin.amount is Uint256 (lossless).
#[cfg(feature = "std3")]
fn overflow_err() -> StdError {
    StdError::msg("coin amount does not fit Coin.amount type")
}

#[cfg(not(feature = "std3"))]
fn overflow_err() -> StdError {
    StdError::generic_err("coin amount does not fit Coin.amount type")
}

fn coin(amount: Uint256, denom: String) -> StdResult<Coin> {
    Ok(Coin {
        denom,
        amount: amount
            .try_into()
            .map_err(|_| overflow_err())?,
    })
}

const KEY: &[u8] = b"stored";

fn save(deps: DepsMut, v: Uint256) -> StdResult<()> {
    deps.storage.set(KEY, &to_json_binary(&v)?);
    Ok(())
}

#[entry_point]
pub fn instantiate(
    deps: DepsMut,
    _env: Env,
    _info: MessageInfo,
    _msg: InstantiateMsg,
) -> StdResult<Response> {
    save(deps, Uint256::zero())?;
    Ok(Response::new())
}

#[entry_point]
pub fn execute(deps: DepsMut, _env: Env, info: MessageInfo, msg: ExecuteMsg) -> StdResult<Response> {
    match msg {
        ExecuteMsg::Echo { amount } => {
            save(deps, amount)?;
            Ok(Response::new().add_attribute("amount", amount.to_string()))
        }
        ExecuteMsg::SendBank { to, denom, amount } => {
            let to: Addr = deps.api.addr_validate(&to)?;
            Ok(Response::new()
                .add_attribute("amount", amount.to_string())
                .add_message(BankMsg::Send {
                    to_address: to.into_string(),
                    amount: vec![coin(amount, denom)?],
                }))
        }
        ExecuteMsg::BurnBank { denom, amount } => Ok(Response::new()
            .add_attribute("amount", amount.to_string())
            .add_message(BankMsg::Burn {
                amount: vec![coin(amount, denom)?],
            })),
        ExecuteMsg::Funds {} => {
            let mut total = Uint256::zero();
            for c in &info.funds {
                total = total.checked_add(Uint256::from(c.amount))?;
            }
            save(deps, total)?;
            Ok(Response::new().add_attribute("total_funds", total.to_string()))
        }
    }
}

#[entry_point]
pub fn query(deps: Deps, _env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Balance { addr, denom } => {
            let r: BalanceResponse = deps
                .querier
                .query(&QueryRequest::Bank(BankQuery::Balance { address: addr, denom }))?;
            to_json_binary(&AmountResponse { amount: Uint256::from(r.amount.amount) })
        }
        QueryMsg::Stored {} => {
            let raw = deps.storage.get(KEY).unwrap_or_default();
            let v: Uint256 = from_json(raw)?;
            to_json_binary(&AmountResponse { amount: v })
        }
    }
}
