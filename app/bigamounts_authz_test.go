package app_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"cosmossdk.io/x/feegrant"

	tmproto "github.com/cometbft/cometbft/proto/tendermint/types"
	"github.com/cosmos/cosmos-sdk/client"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/cosmos/cosmos-sdk/x/auth/ante"
	"github.com/cosmos/cosmos-sdk/x/authz"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"

	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

func (e *env) grant(granter, grantee sdk.AccAddress, a authz.Authorization) {
	e.t.Helper()
	exp := e.ctx.BlockTime().Add(24 * time.Hour)
	msg, err := authz.NewMsgGrant(granter, grantee, a, &exp)
	require.NoError(e.t, err)
	e.mustExec(msg)
}

func (e *env) execAs(grantee sdk.AccAddress, msgs ...sdk.Msg) error {
	m := authz.NewMsgExec(grantee, msgs)
	return e.exec(&m)
}

func (e *env) revoke(granter, grantee sdk.AccAddress, typeURL string) error {
	m := authz.NewMsgRevoke(granter, grantee, typeURL)
	return e.exec(&m)
}

func (e *env) sendLimit(grantee, granter sdk.AccAddress) (string, bool) {
	a, _ := e.s.App.AppKeepers.AuthzKeeper.GetAuthorization(e.ctx, grantee, granter, sdk.MsgTypeURL(&banktypes.MsgSend{}))
	if a == nil {
		return "", false
	}
	sa, ok := a.(*banktypes.SendAuthorization)
	require.True(e.t, ok)
	return sa.SpendLimit.String(), true
}

// Scenario 6: authz with SendAuthorization.
func TestBigAmounts_AuthzSend(t *testing.T) {
	e := newEnv(t)
	granter, grantee, dst := e.addr(0), e.addr(1), e.addr(2)

	d1 := e.createToken(granter, "AUTHONE", maxUint256(), 18)
	d2 := e.createToken(granter, "AUTHTWO", "999999999999999999999999999999999999", 18)
	sendURL := sdk.MsgTypeURL(&banktypes.MsgSend{})
	d2all := "999999999999999999999999999999999999"

	// limit with two denoms; the limit of d1 is less than the balance
	limitD1 := bigAdd(pow10(40), "17")
	e.grant(granter, grantee, banktypes.NewSendAuthorization(sdk.NewCoins(coin(d1, limitD1), coin(d2, d2all)), nil))
	lim, ok := e.sendLimit(grantee, granter)
	require.True(t, ok)
	require.Equal(t, sdk.NewCoins(coin(d1, limitD1), coin(d2, d2all)).String(), lim)

	// spend within the limit, balances and the remaining limit are exact
	x1 := bigAdd(pow10(39), "123456789")
	require.NoError(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, x1)))))
	require.Equal(t, bigSub(maxUint256(), x1), e.bal(granter, d1))
	require.Equal(t, x1, e.bal(dst, d1))
	require.Equal(t, "0", e.bal(grantee, d1), "grantee never gets anything")
	rem := bigSub(limitD1, x1)
	lim, _ = e.sendLimit(grantee, granter)
	require.Equal(t, sdk.NewCoins(coin(d1, rem), coin(d2, d2all)).String(), lim)

	// one unit above the remaining limit: rejected, nothing changes
	require.ErrorContains(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, bigAdd(rem, "1"))))), "requested amount is more than spend limit")
	require.Equal(t, x1, e.bal(dst, d1))
	lim2, _ := e.sendLimit(grantee, granter)
	require.Equal(t, lim, lim2)
	// a denom outside of the limit
	d3 := e.createToken(granter, "AUTHTHREE", "100", 0)
	require.ErrorContains(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d3, "1")))), "requested amount is more than spend limit")
	// two sends in one exec: the second one crosses the limit, the whole exec fails
	require.ErrorContains(t, e.execAs(grantee,
		banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, rem))),
		banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, "1")))), "requested amount is more than spend limit")
	require.Equal(t, x1, e.bal(dst, d1))
	lim2, _ = e.sendLimit(grantee, granter)
	require.Equal(t, lim, lim2)

	// the d2 amount to the last digit and the d1 remainder, in one message
	require.NoError(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, rem), coin(d2, d2all)))))
	require.Equal(t, limitD1, e.bal(dst, d1))
	require.Equal(t, d2all, e.bal(dst, d2))
	// the limit is exhausted: the grant is gone and exec fails
	_, ok = e.sendLimit(grantee, granter)
	require.False(t, ok)
	require.ErrorIs(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, "1")))), authz.ErrNoAuthorizationFound)

	// revoke after a fresh grant, then exec again
	e.grant(granter, grantee, banktypes.NewSendAuthorization(sdk.NewCoins(coin(d1, maxUint256())), nil))
	require.NoError(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, "5")))))
	lim, _ = e.sendLimit(grantee, granter)
	require.Equal(t, coin(d1, bigSub(maxUint256(), "5")).String(), lim)
	require.NoError(t, e.revoke(granter, grantee, sendURL))
	require.ErrorIs(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, "1")))), authz.ErrNoAuthorizationFound)
	// revoking again fails
	require.ErrorIs(t, e.revoke(granter, grantee, sendURL), authz.ErrNoAuthorizationFound)
	require.Equal(t, bigAdd(limitD1, "5"), e.bal(dst, d1))

	// the allowed list restricts recipients
	e.grant(granter, grantee, banktypes.NewSendAuthorization(sdk.NewCoins(coin(d1, "1000")), []sdk.AccAddress{dst}))
	require.ErrorIs(t, e.execAs(grantee, banktypes.NewMsgSend(granter, grantee, sdk.NewCoins(coin(d1, "1")))), sdkerrors.ErrUnauthorized)
	require.NoError(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, "1000")))))
	_, ok = e.sendLimit(grantee, granter)
	require.False(t, ok)

	// total supplies are untouched by all of this
	require.Equal(t, maxUint256(), e.supply(d1))
	require.Equal(t, d2all, e.supply(d2))
}

func TestBigAmounts_AuthzGeneric(t *testing.T) {
	e := newEnv(t)
	granter, grantee, dst := e.addr(0), e.addr(1), e.addr(2)
	whole := "1000000000000000000053454"
	d1 := e.createToken(granter, "GENONE", whole, 18)
	sendURL := sdk.MsgTypeURL(&banktypes.MsgSend{})

	e.grant(granter, grantee, authz.NewGenericAuthorization(sendURL))
	require.NoError(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, whole)))))
	require.Equal(t, "0", e.bal(granter, d1))
	require.Equal(t, whole, e.bal(dst, d1))
	// generic grants are not consumed
	require.NoError(t, e.send(dst, granter, coin(d1, whole)))
	require.NoError(t, e.execAs(grantee, banktypes.NewMsgSend(granter, dst, sdk.NewCoins(coin(d1, "1")))))
	// a message of another type is not covered by a send grant
	require.ErrorIs(t, e.execAs(grantee, tokentypes.NewMsgBurn(granter.String(), d1, mustInt(t, "1"))), authz.ErrNoAuthorizationFound)

	// the grantee mints and burns huge amounts on behalf of the token owner
	mintURL := sdk.MsgTypeURL(&tokentypes.MsgMint{})
	burnURL := sdk.MsgTypeURL(&tokentypes.MsgBurn{})
	e.grant(granter, grantee, authz.NewGenericAuthorization(mintURL))
	e.grant(granter, grantee, authz.NewGenericAuthorization(burnURL))
	big := "115792089237316195423570985008687907853269984665640564039457"
	before := e.supply(d1)
	require.NoError(t, e.execAs(grantee, tokentypes.NewMsgMint(granter.String(), d1, mustInt(t, big), dst.String())))
	require.Equal(t, bigAdd(before, big), e.supply(d1))
	// overflow inside exec: rejected, state intact
	require.ErrorContains(t, e.execAs(grantee, tokentypes.NewMsgMint(granter.String(), d1, mustInt(t, maxUint256()), dst.String())), "TotalSupply cannot exceed 2^256-1")
	require.Equal(t, bigAdd(before, big), e.supply(d1))
	// burn more than the owner holds
	require.ErrorContains(t, e.execAs(grantee, tokentypes.NewMsgBurn(granter.String(), d1, mustInt(t, bigAdd(e.bal(granter, d1), "1")))), "account balance is not enough to burn")
	require.NoError(t, e.send(dst, granter, coin(d1, big)))
	require.NoError(t, e.execAs(grantee, tokentypes.NewMsgBurn(granter.String(), d1, mustInt(t, big))))
	require.Equal(t, before, e.supply(d1))

	// revoke the mint and burn rights: the next exec fails
	require.NoError(t, e.revoke(granter, grantee, mintURL))
	require.ErrorIs(t, e.execAs(grantee, tokentypes.NewMsgMint(granter.String(), d1, mustInt(t, "1"), dst.String())), authz.ErrNoAuthorizationFound)
	require.NoError(t, e.revoke(granter, grantee, burnURL))
	require.ErrorIs(t, e.execAs(grantee, tokentypes.NewMsgBurn(granter.String(), d1, mustInt(t, "1"))), authz.ErrNoAuthorizationFound)
	require.Equal(t, before, e.supply(d1))
}

// Scenario 6b: StakeAuthorization grant / exec / revoke.
func TestBigAmounts_AuthzStake(t *testing.T) {
	e := newEnv(t)
	e.ctx = e.ctx.WithConsensusParams(tmproto.ConsensusParams{Validator: &tmproto.ValidatorParams{PubKeyTypes: []string{"ed25519"}}})
	granter, grantee := e.addr(0), e.addr(1)
	valAddr := e.newValidator(e.addr(2), "bigamounts-val-authz")
	va, err := sdk.ValAddressFromBech32(valAddr)
	require.NoError(t, err)
	e.fund(granter, bondDenom, pow10(30))

	maxTokens := coin(bondDenom, bigAdd("8000000000000000000000000", "99")) // validator power (tokens/1e6) must fit int64
	sa, err := stakingtypes.NewStakeAuthorization([]sdk.ValAddress{va}, nil, stakingtypes.AuthorizationType_AUTHORIZATION_TYPE_DELEGATE, &maxTokens)
	require.NoError(t, err)
	e.grant(granter, grantee, sa)
	delegateURL := sdk.MsgTypeURL(&stakingtypes.MsgDelegate{})

	remaining := func() (string, bool) {
		a, _ := e.s.App.AppKeepers.AuthzKeeper.GetAuthorization(e.ctx, grantee, granter, delegateURL)
		if a == nil {
			return "", false
		}
		return a.(*stakingtypes.StakeAuthorization).MaxTokens.Amount.String(), true
	}

	balBefore := e.bal(granter, bondDenom)
	first := bigAdd(pow10(24), "1")
	require.NoError(t, e.execAs(grantee, stakingtypes.NewMsgDelegate(granter.String(), valAddr, coin(bondDenom, first))))
	require.Equal(t, bigSub(balBefore, first), e.bal(granter, bondDenom))
	require.Equal(t, shares(t, first), e.delegationShares(granter, valAddr))
	left, ok := remaining()
	require.True(t, ok)
	require.Equal(t, bigSub(maxTokens.Amount.String(), first), left)

	// above the remaining limit by one: rejected, nothing changes
	require.ErrorContains(t, e.execAs(grantee, stakingtypes.NewMsgDelegate(granter.String(), valAddr, coin(bondDenom, bigAdd(left, "1")))), "negative")
	require.Equal(t, shares(t, first), e.delegationShares(granter, valAddr))
	left2, _ := remaining()
	require.Equal(t, left, left2)
	// another validator is not allowed
	other := sdk.ValAddress(e.addr(1)).String()
	require.ErrorContains(t, e.execAs(grantee, stakingtypes.NewMsgDelegate(granter.String(), other, coin(bondDenom, "1"))), "cannot delegate/undelegate to")
	// undelegate is not covered by a delegate grant
	require.ErrorIs(t, e.execAs(grantee, stakingtypes.NewMsgUndelegate(granter.String(), valAddr, coin(bondDenom, "1"))), authz.ErrNoAuthorizationFound)

	// the whole remaining limit, the grant disappears
	require.NoError(t, e.execAs(grantee, stakingtypes.NewMsgDelegate(granter.String(), valAddr, coin(bondDenom, left))))
	require.Equal(t, shares(t, maxTokens.Amount.String()), e.delegationShares(granter, valAddr))
	_, ok = remaining()
	require.False(t, ok)
	require.ErrorIs(t, e.execAs(grantee, stakingtypes.NewMsgDelegate(granter.String(), valAddr, coin(bondDenom, "1"))), authz.ErrNoAuthorizationFound)

	// new grant + revoke + exec
	e.grant(granter, grantee, sa)
	require.NoError(t, e.revoke(granter, grantee, delegateURL))
	require.ErrorIs(t, e.execAs(grantee, stakingtypes.NewMsgDelegate(granter.String(), valAddr, coin(bondDenom, "1"))), authz.ErrNoAuthorizationFound)
	require.Equal(t, shares(t, maxTokens.Amount.String()), e.delegationShares(granter, valAddr))

	// unbonding authorization with a very large limit
	ua, err := stakingtypes.NewStakeAuthorization([]sdk.ValAddress{va}, nil, stakingtypes.AuthorizationType_AUTHORIZATION_TYPE_UNDELEGATE, &maxTokens)
	require.NoError(t, err)
	e.grant(granter, grantee, ua)
	part := "12345678901234567890123"
	require.NoError(t, e.execAs(grantee, stakingtypes.NewMsgUndelegate(granter.String(), valAddr, coin(bondDenom, part))))
	require.Equal(t, shares(t, bigSub(maxTokens.Amount.String(), part)), e.delegationShares(granter, valAddr))
	require.ErrorContains(t, e.execAs(grantee, stakingtypes.NewMsgUndelegate(granter.String(), valAddr, maxTokens)), "negative")
}

// Scenario 7: feegrant. Fees are charged by the same ante decorator that the app uses.
func TestBigAmounts_Feegrant(t *testing.T) {
	e := newEnv(t)
	granter, grantee, dst := e.addr(0), e.addr(1), e.addr(2)
	e.fund(granter, bondDenom, pow10(34))
	app := e.s.App

	limit := bigAdd(pow10(30), "12345")
	allowance := &feegrant.BasicAllowance{SpendLimit: sdk.NewCoins(coin(bondDenom, limit))}
	gm, err := feegrant.NewMsgGrantAllowance(allowance, granter, grantee)
	require.NoError(t, err)
	e.mustExec(gm)

	remaining := func() (string, bool) {
		a, err := app.AppKeepers.FeeGrantKeeper.GetAllowance(e.ctx, granter, grantee)
		if err != nil {
			return "", false
		}
		return a.(*feegrant.BasicAllowance).SpendLimit.AmountOf(bondDenom).String(), true
	}
	got, ok := remaining()
	require.True(t, ok)
	require.Equal(t, limit, got)

	dfd := ante.NewDeductFeeDecorator(app.AppKeepers.AccountKeeper, app.AppKeepers.BankKeeper, app.AppKeepers.FeeGrantKeeper, nil)
	next := func(ctx sdk.Context, _ sdk.Tx, _ bool) (sdk.Context, error) { return ctx, nil }
	charge := func(fee string) error {
		b := app.GetTxConfig().NewTxBuilder()
		require.NoError(t, b.SetMsgs(banktypes.NewMsgSend(grantee, dst, sdk.NewCoins(coin(bondDenom, "1")))))
		b.SetGasLimit(200000)
		b.SetFeeAmount(sdk.NewCoins(coin(bondDenom, fee)))
		b.SetFeePayer(grantee)
		b.SetFeeGranter(granter)
		return chargeFee(e, dfd, b, next)
	}

	collector := app.AppKeepers.AccountKeeper.GetModuleAddress("fee_collector")
	collBefore := e.bal(collector, bondDenom)
	granterBefore := e.bal(granter, bondDenom)
	granteeBefore := e.bal(grantee, bondDenom)

	fee1 := bigAdd(pow10(29), "7")
	require.NoError(t, charge(fee1))
	require.Equal(t, bigSub(granterBefore, fee1), e.bal(granter, bondDenom))
	require.Equal(t, granteeBefore, e.bal(grantee, bondDenom), "grantee pays nothing")
	require.Equal(t, bigAdd(collBefore, fee1), e.bal(collector, bondDenom))
	left, _ := remaining()
	require.Equal(t, bigSub(limit, fee1), left)

	// above the remaining limit by one unit
	require.ErrorIs(t, charge(bigAdd(left, "1")), feegrant.ErrFeeLimitExceeded)
	left2, _ := remaining()
	require.Equal(t, left, left2)
	require.Equal(t, bigSub(granterBefore, fee1), e.bal(granter, bondDenom))

	// exactly the remaining limit: the allowance is deleted
	require.NoError(t, charge(left))
	require.Equal(t, bigSub(granterBefore, limit), e.bal(granter, bondDenom))
	require.Equal(t, bigAdd(collBefore, limit), e.bal(collector, bondDenom))
	_, ok = remaining()
	require.False(t, ok)
	require.ErrorIs(t, charge("1"), sdkerrors.ErrNotFound)

	// an allowance larger than the granter's balance: the fee cannot be paid
	gm, err = feegrant.NewMsgGrantAllowance(&feegrant.BasicAllowance{SpendLimit: sdk.NewCoins(coin(bondDenom, maxUint256()))}, granter, grantee)
	require.NoError(t, err)
	e.mustExec(gm)
	require.ErrorIs(t, charge(bigAdd(e.bal(granter, bondDenom), "1")), sdkerrors.ErrInsufficientFunds)
	left, _ = remaining()
	require.Equal(t, maxUint256(), left)
	require.NoError(t, charge("1000000000000000000000000000000000"))
	left, _ = remaining()
	require.Equal(t, bigSub(maxUint256(), "1000000000000000000000000000000000"), left)

	// revoke, then the fee cannot be charged any more
	rm := feegrant.NewMsgRevokeAllowance(granter, grantee)
	e.mustExec(&rm)
	_, ok = remaining()
	require.False(t, ok)
	require.ErrorIs(t, charge("1"), sdkerrors.ErrNotFound)
}

// chargeFee runs the fee deduction in a cache context, written only on success.
func chargeFee(e *env, dfd ante.DeductFeeDecorator, b client.TxBuilder, next sdk.AnteHandler) error {
	cctx, write := e.ctx.CacheContext()
	_, err := dfd.AnteHandle(cctx, b.GetTx(), false, next)
	if err != nil {
		return err
	}
	write()
	return nil
}
