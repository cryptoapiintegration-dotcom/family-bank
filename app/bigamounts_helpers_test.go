package app_test

import (
	"fmt"
	"math/big"
	"testing"

	"github.com/stretchr/testify/require"

	"cosmossdk.io/log"
	"cosmossdk.io/math"

	"github.com/cosmos/cosmos-sdk/baseapp"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	"github.com/firmachain/firmachain/app/apptesting"
	appparams "github.com/firmachain/firmachain/app/params"
	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

const bondDenom = "ufct"

// env is a full application (all keepers and the message router) used to
// execute messages exactly the way a transaction does: every message runs in
// a cache context that is written only when the handler succeeds.
type env struct {
	t    *testing.T
	s    *apptesting.TestSuite
	ctx  sdk.Context
	accs []apptesting.AddressWithKeys
}

func newEnv(t *testing.T) *env {
	t.Helper()
	s := &apptesting.TestSuite{}
	s.SetT(t)
	s.Logger = log.NewNopLogger()
	s.ChainId = "colosseum-1"
	s.BondDenom = appparams.DefaultBondDenom
	s.App, s.Ctx, s.TestAccs = apptesting.SetupApp(t, s.ChainId, s.BondDenom)
	return &env{t: t, s: s, ctx: s.Ctx, accs: s.TestAccs}
}

func (e *env) addr(i int) sdk.AccAddress { return e.accs[i].Address }

// exec runs a message through the application message router in a cache
// context, writing it only on success (same as baseapp.runMsgs).
//
// A panic inside a handler is turned into an error like baseapp.runTx does
// (it recovers it and fails the transaction), and is logged by the test.
func (e *env) exec(msg sdk.Msg) (err error) {
	handler := e.s.App.MsgServiceRouter().Handler(msg)
	require.NotNil(e.t, handler, "no handler for %T", msg)
	defer func() {
		if r := recover(); r != nil {
			e.t.Logf("handler of %T panicked (recovered by baseapp in a real tx): %v", msg, r)
			err = fmt.Errorf("panic: %v", r)
		}
	}()
	cctx, write := e.ctx.CacheContext()
	_, err = handler(cctx, msg)
	if err != nil {
		return err
	}
	write()
	return nil
}

func (e *env) mustExec(msg sdk.Msg) {
	e.t.Helper()
	require.NoError(e.t, e.exec(msg))
}

func (e *env) bal(a sdk.AccAddress, denom string) string {
	return e.s.App.AppKeepers.BankKeeper.GetBalance(e.ctx, a, denom).Amount.String()
}

func (e *env) supply(denom string) string {
	return e.s.App.AppKeepers.BankKeeper.GetSupply(e.ctx, denom).Amount.String()
}

func (e *env) createToken(owner sdk.AccAddress, symbol string, supply string, decimal uint64) string {
	e.t.Helper()
	msg := tokentypes.NewMsgCreateToken(owner.String(), "Name "+symbol, symbol, "uri", mustInt(e.t, supply), decimal, true, true)
	e.mustExec(msg)
	return tokentypes.TokenIDFromSymbol(symbol)
}

func (e *env) mint(owner sdk.AccAddress, denom, amount string, to sdk.AccAddress) error {
	return e.exec(tokentypes.NewMsgMint(owner.String(), denom, mustInt(e.t, amount), to.String()))
}

func (e *env) burn(owner sdk.AccAddress, denom, amount string) error {
	return e.exec(tokentypes.NewMsgBurn(owner.String(), denom, mustInt(e.t, amount)))
}

func (e *env) send(from, to sdk.AccAddress, coins ...sdk.Coin) error {
	return e.exec(banktypes.NewMsgSend(from, to, sdk.NewCoins(coins...)))
}

func (e *env) fund(a sdk.AccAddress, denom, amount string) {
	apptesting.MustFundAccount(e.s.App, e.ctx, a, denom, mustInt(e.t, amount))
}

// bankQuery returns a bank query client going through the app gRPC query
// router (including the protobuf marshalling of requests and responses).
func (e *env) bankQuery() banktypes.QueryClient {
	return banktypes.NewQueryClient(&baseapp.QueryServiceTestHelper{
		GRPCQueryRouter: e.s.App.GRPCQueryRouter(),
		Ctx:             e.ctx,
	})
}

func mustInt(t *testing.T, s string) math.Int {
	t.Helper()
	v, ok := math.NewIntFromString(s)
	require.True(t, ok, "bad int %q", s)
	return v
}

func pow2(n uint) string {
	return new(big.Int).Lsh(big.NewInt(1), n).String()
}

func pow10(n int64) string {
	return new(big.Int).Exp(big.NewInt(10), big.NewInt(n), nil).String()
}

func bigAdd(a, b string) string {
	x, _ := new(big.Int).SetString(a, 10)
	y, _ := new(big.Int).SetString(b, 10)
	return new(big.Int).Add(x, y).String()
}

func bigSub(a, b string) string {
	x, _ := new(big.Int).SetString(a, 10)
	y, _ := new(big.Int).SetString(b, 10)
	return new(big.Int).Sub(x, y).String()
}

// maxUint256 is 2^256-1 (the math.Int limit).
func maxUint256() string { return bigSub(pow2(256), "1") }

func coin(denom, amount string) sdk.Coin {
	v, ok := math.NewIntFromString(amount)
	if !ok {
		panic("bad int " + amount)
	}
	return sdk.NewCoin(denom, v)
}

// repeatDigits returns a decimal number of exactly n digits (123456789123...).
func repeatDigits(n int) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = byte('1' + i%9)
	}
	return string(b)
}
