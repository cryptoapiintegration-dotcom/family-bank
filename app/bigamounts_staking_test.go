package app_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"cosmossdk.io/math"

	tmproto "github.com/cometbft/cometbft/proto/tendermint/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/ed25519"
	sdk "github.com/cosmos/cosmos-sdk/types"
	distrtypes "github.com/cosmos/cosmos-sdk/x/distribution/types"
	minttypes "github.com/cosmos/cosmos-sdk/x/mint/types"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
)

// newValidator creates a validator (commission 10%, self delegation 1 FCT)
// through MsgCreateValidator and returns its operator address.
func (e *env) newValidator(op sdk.AccAddress, secret string) string {
	e.t.Helper()
	valAddr := sdk.ValAddress(op).String()
	e.fund(op, bondDenom, pow10(19))
	cv, err := stakingtypes.NewMsgCreateValidator(valAddr, ed25519.GenPrivKeyFromSecret([]byte(secret)).PubKey(), coin(bondDenom, pow10(18)),
		stakingtypes.NewDescription(secret, "", "", "", ""),
		stakingtypes.NewCommissionRates(math.LegacyMustNewDecFromStr("0.1"), math.LegacyMustNewDecFromStr("0.2"), math.LegacyMustNewDecFromStr("0.01")),
		math.NewInt(1))
	require.NoError(e.t, err)
	e.mustExec(cv)
	return valAddr
}

func (e *env) delegationShares(del sdk.AccAddress, val string) math.LegacyDec {
	va, err := sdk.ValAddressFromBech32(val)
	require.NoError(e.t, err)
	d, err := e.s.App.AppKeepers.StakingKeeper.GetDelegation(e.ctx, del, va)
	if err != nil {
		return math.LegacyZeroDec()
	}
	return d.Shares
}

func (e *env) validator(val string) stakingtypes.Validator {
	va, err := sdk.ValAddressFromBech32(val)
	require.NoError(e.t, err)
	v, err := e.s.App.AppKeepers.StakingKeeper.GetValidator(e.ctx, va)
	require.NoError(e.t, err)
	return v
}

func (e *env) poolBal(name string) string {
	k := e.s.App.AppKeepers.StakingKeeper
	switch name {
	case "bonded":
		return e.bal(k.GetBondedPool(e.ctx).GetAddress(), bondDenom)
	default:
		return e.bal(k.GetNotBondedPool(e.ctx).GetAddress(), bondDenom)
	}
}

func shares(t *testing.T, amount string) math.LegacyDec {
	return math.LegacyNewDecFromInt(mustInt(t, amount))
}

// Scenario 5: staking with ufct amounts above 2^64.
func TestBigAmounts_Staking(t *testing.T) {
	e := newEnv(t)
	// consensus params are needed by MsgCreateValidator (allowed pubkey types)
	e.ctx = e.ctx.WithConsensusParams(tmproto.ConsensusParams{Validator: &tmproto.ValidatorParams{PubKeyTypes: []string{"ed25519"}}})

	// Two validators created through MsgCreateValidator (exchange rate 1:1).
	// The genesis validator of the test app has a synthetic 1e18 tokens per
	// share rate, which would only obscure the arithmetic.
	del := e.addr(0)
	val1Addr := e.newValidator(e.addr(1), "bigamounts-val1")
	val2Addr := e.newValidator(e.addr(2), "bigamounts-val2")
	val1 := e.validator(val1Addr)

	huge := bigAdd(pow10(21), "12345") // > 2^64 (1.8e19)
	e.fund(del, bondDenom, pow10(30))
	delBefore := e.bal(del, bondDenom)

	// ---- delegate
	v1Tokens := val1.Tokens.String()
	// new validators are not bonded (no block was produced): their tokens
	// are held by the not-bonded pool
	bondedBefore := e.poolBal("notbonded")
	require.NoError(t, e.exec(stakingtypes.NewMsgDelegate(del.String(), val1Addr, coin(bondDenom, huge))))
	require.Equal(t, bigSub(delBefore, huge), e.bal(del, bondDenom))
	require.Equal(t, shares(t, huge), e.delegationShares(del, val1Addr))
	require.Equal(t, bigAdd(v1Tokens, huge), e.validator(val1Addr).Tokens.String())
	require.Equal(t, bigAdd(bondedBefore, huge), e.poolBal("notbonded"))

	// more than the balance: error and nothing changes
	delBal := e.bal(del, bondDenom)
	require.ErrorContains(t, e.exec(stakingtypes.NewMsgDelegate(del.String(), val1Addr, coin(bondDenom, bigAdd(delBal, "1")))), "insufficient funds")
	require.Equal(t, delBal, e.bal(del, bondDenom))
	require.Equal(t, shares(t, huge), e.delegationShares(del, val1Addr))
	require.ErrorContains(t, e.exec(stakingtypes.NewMsgDelegate(del.String(), val1Addr, coin(bondDenom, maxUint256()))), "maximum total voting power")
	require.Equal(t, delBal, e.bal(del, bondDenom))
	// The 18-decimal power limit rejects a request over ~1.15e36 ufct before
	// the SDK converts validator power to int64.
	require.ErrorContains(t, e.exec(stakingtypes.NewMsgDelegate(del.String(), val1Addr, coin(bondDenom, pow10(37)))), "maximum total voting power")
	require.Equal(t, delBal, e.bal(del, bondDenom))
	require.Equal(t, bigAdd(v1Tokens, huge), e.validator(val1Addr).Tokens.String())
	// the delegator cannot undelegate more than the delegation, by one unit
	require.ErrorContains(t, e.exec(stakingtypes.NewMsgUndelegate(del.String(), val1Addr, coin(bondDenom, bigAdd(huge, "1")))), "invalid shares amount")
	require.Equal(t, shares(t, huge), e.delegationShares(del, val1Addr))
	require.ErrorContains(t, e.exec(stakingtypes.NewMsgUndelegate(del.String(), val1Addr, coin(bondDenom, maxUint256()))), "maximum total voting power")

	// ---- redelegate a part to val2
	redel := bigAdd(pow10(20), "777")
	val2Tokens := e.validator(val2Addr).Tokens.String()
	require.NoError(t, e.exec(stakingtypes.NewMsgBeginRedelegate(del.String(), val1Addr, val2Addr, coin(bondDenom, redel))))
	leftOn1 := bigSub(huge, redel)
	require.Equal(t, shares(t, leftOn1), e.delegationShares(del, val1Addr))
	require.Equal(t, shares(t, redel), e.delegationShares(del, val2Addr))
	require.Equal(t, bigAdd(val2Tokens, redel), e.validator(val2Addr).Tokens.String())
	require.Equal(t, bigAdd(v1Tokens, leftOn1), e.validator(val1Addr).Tokens.String())
	require.Equal(t, delBal, e.bal(del, bondDenom), "redelegation does not touch liquid balance")
	// redelegating more than what is on val1 fails
	require.ErrorContains(t, e.exec(stakingtypes.NewMsgBeginRedelegate(del.String(), val1Addr, val2Addr, coin(bondDenom, bigAdd(leftOn1, "1")))), "invalid shares amount")
	require.Equal(t, shares(t, leftOn1), e.delegationShares(del, val1Addr))

	// ---- undelegate a part from val1
	undel := bigAdd(pow10(19), "999")
	notBondedBefore := e.poolBal("notbonded")
	require.NoError(t, e.exec(stakingtypes.NewMsgUndelegate(del.String(), val1Addr, coin(bondDenom, undel))))
	require.Equal(t, shares(t, bigSub(leftOn1, undel)), e.delegationShares(del, val1Addr))
	require.Equal(t, delBal, e.bal(del, bondDenom), "unbonding tokens are not liquid yet")
	// the tokens only move from the validator to the unbonding entry, both in the same pool
	require.Equal(t, notBondedBefore, e.poolBal("notbonded"))

	// ---- the unbonding completes after the unbonding time, the exact amount returns
	unbondingTime, err := e.s.App.AppKeepers.StakingKeeper.UnbondingTime(e.ctx)
	require.NoError(t, err)
	e.ctx = e.ctx.WithBlockTime(e.ctx.BlockTime().Add(unbondingTime + time.Hour))
	val1Op, err := sdk.ValAddressFromBech32(val1Addr)
	require.NoError(t, err)
	got, err := e.s.App.AppKeepers.StakingKeeper.CompleteUnbonding(e.ctx, del, val1Op)
	require.NoError(t, err)
	require.Equal(t, undel, got.AmountOf(bondDenom).String())
	require.Equal(t, bigAdd(delBal, undel), e.bal(del, bondDenom))
	require.Equal(t, bigSub(notBondedBefore, undel), e.poolBal("notbonded"))

	// ---- undelegate everything that is left on val2 and val1
	require.NoError(t, e.exec(stakingtypes.NewMsgUndelegate(del.String(), val2Addr, coin(bondDenom, redel))))
	require.NoError(t, e.exec(stakingtypes.NewMsgUndelegate(del.String(), val1Addr, coin(bondDenom, bigSub(leftOn1, undel)))))
	require.True(t, e.delegationShares(del, val1Addr).IsZero())
	require.True(t, e.delegationShares(del, val2Addr).IsZero())
	require.Equal(t, v1Tokens, e.validator(val1Addr).Tokens.String())
	require.Equal(t, val2Tokens, e.validator(val2Addr).Tokens.String())

	// after the unbonding time everything comes back, to the last unit
	e.ctx = e.ctx.WithBlockTime(e.ctx.BlockTime().Add(unbondingTime + time.Hour))
	for _, v := range []string{val1Addr, val2Addr} {
		va, err := sdk.ValAddressFromBech32(v)
		require.NoError(t, err)
		_, err = e.s.App.AppKeepers.StakingKeeper.CompleteUnbonding(e.ctx, del, va)
		require.NoError(t, err)
	}
	require.Equal(t, bigAdd(delBal, huge), e.bal(del, bondDenom))
	require.Equal(t, bigSub(notBondedBefore, huge), e.poolBal("notbonded"))
}

// Scenario 5b: claim rewards of a huge delegation, exact to the last digit.
func TestBigAmounts_StakingRewards(t *testing.T) {
	e := newEnv(t)
	e.ctx = e.ctx.WithConsensusParams(tmproto.ConsensusParams{Validator: &tmproto.ValidatorParams{PubKeyTypes: []string{"ed25519"}}})

	del, opAcc := e.addr(1), e.addr(2)
	val2Addr := e.newValidator(opAcc, "bigamounts-val-r")

	stake := bigAdd(pow10(21), "12345")
	e.fund(del, bondDenom, pow10(30))
	require.NoError(t, e.exec(stakingtypes.NewMsgDelegate(del.String(), val2Addr, coin(bondDenom, stake))))
	// the SDK does not pay rewards for a delegation made in the current block
	e.ctx = e.ctx.WithBlockHeight(e.ctx.BlockHeight() + 1)
	tokens := e.validator(val2Addr).Tokens
	require.Equal(t, bigAdd(pow10(18), stake), tokens.String())

	// allocate 10 * 7 * tokens: 10% commission leaves exactly 63 * tokens for
	// the delegators, i.e. 63 per staked unit
	alloc := tokens.MulRaw(70)
	bk := e.s.App.AppKeepers.BankKeeper
	allocCoins := sdk.NewCoins(sdk.NewCoin(bondDenom, alloc))
	require.NoError(t, bk.MintCoins(e.ctx, minttypes.ModuleName, allocCoins))
	require.NoError(t, bk.SendCoinsFromModuleToModule(e.ctx, minttypes.ModuleName, distrtypes.ModuleName, allocCoins))
	val, err := e.s.App.AppKeepers.StakingKeeper.GetValidator(e.ctx, sdk.ValAddress(opAcc))
	require.NoError(t, err)
	require.NoError(t, e.s.App.AppKeepers.DistrKeeper.AllocateTokensToValidator(e.ctx, val, sdk.NewDecCoinsFromCoins(allocCoins...)))

	before := e.bal(del, bondDenom)
	require.NoError(t, e.exec(distrtypes.NewMsgWithdrawDelegatorReward(del.String(), val2Addr)))
	expected := mustInt(t, stake).MulRaw(63).String()
	require.Equal(t, bigAdd(before, expected), e.bal(del, bondDenom))

	// the operator withdraws his commission and own share: 7*tokens commission
	// plus 63 * selfDelegation
	opBefore := e.bal(opAcc, bondDenom)
	require.NoError(t, e.exec(distrtypes.NewMsgWithdrawValidatorCommission(val2Addr)))
	require.Equal(t, bigAdd(opBefore, tokens.MulRaw(7).String()), e.bal(opAcc, bondDenom))
	opBefore = e.bal(opAcc, bondDenom)
	require.NoError(t, e.exec(distrtypes.NewMsgWithdrawDelegatorReward(opAcc.String(), val2Addr)))
	require.Equal(t, bigAdd(opBefore, mustInt(t, pow10(18)).MulRaw(63).String()), e.bal(opAcc, bondDenom))

	// everything allocated was paid out: the distribution module holds nothing
	// but dust-free zero rewards
	distAddr := e.s.App.AppKeepers.AccountKeeper.GetModuleAddress(distrtypes.ModuleName)
	require.Equal(t, "0", e.bal(distAddr, bondDenom))
}
