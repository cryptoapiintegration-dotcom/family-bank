package app_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"cosmossdk.io/math"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"

	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
)

// Scenario 4: MsgSend / MsgMultiSend with huge amounts and several denoms.
func TestBigAmounts_BankSend(t *testing.T) {
	e := newEnv(t)
	a, b, c := e.addr(0), e.addr(1), e.addr(2)

	d1 := e.createToken(a, "BANKONE", maxUint256(), 18)
	d2 := e.createToken(a, "BANKTWO", "999999999999999999999999999999999999", 18)
	d3 := e.createToken(b, "BANKTHREE", "1000000000000000000053454", 6)
	tokens := []string{d1, d2, d3}
	holders := []sdk.AccAddress{a, b, c}

	supplies := map[string]string{}
	for _, d := range tokens {
		supplies[d] = e.supply(d)
	}
	// the sum of the balances of all holders must stay equal to the supply
	checkInvariant := func() {
		t.Helper()
		for _, d := range tokens {
			require.Equal(t, supplies[d], e.supply(d), d)
			sum := math.ZeroInt()
			for _, acc := range holders {
				sum = sum.Add(mustInt(t, e.bal(acc, d)))
			}
			require.Equal(t, supplies[d], sum.String(), d)
		}
	}
	checkInvariant()

	// the full balance of a max-size token goes through exactly
	require.NoError(t, e.send(a, b, coin(d1, maxUint256())))
	require.Equal(t, "0", e.bal(a, d1))
	require.Equal(t, maxUint256(), e.bal(b, d1))
	checkInvariant()

	// leave a single unit behind, then try to send more than there is
	require.NoError(t, e.send(b, c, coin(d1, bigSub(maxUint256(), "1"))))
	require.Equal(t, "1", e.bal(b, d1))
	require.Equal(t, bigSub(maxUint256(), "1"), e.bal(c, d1))
	require.ErrorIs(t, e.send(b, c, coin(d1, "2")), sdkerrors.ErrInsufficientFunds)
	require.Equal(t, "1", e.bal(b, d1))
	require.Equal(t, bigSub(maxUint256(), "1"), e.bal(c, d1))
	checkInvariant()

	// a receiver cannot overflow: bank supply is already <= 2^256-1, so the sum
	// of any two balances is as well; send 1 back to c, which reaches the maximum
	require.NoError(t, e.send(b, c, coin(d1, "1")))
	require.Equal(t, maxUint256(), e.bal(c, d1))
	checkInvariant()

	// a different holder moves part of another token, to exact digits
	require.NoError(t, e.send(a, c, coin(d2, "123456789012345678901234567890123456")))
	require.Equal(t, "876543210987654321098765432109876543", e.bal(a, d2))
	require.Equal(t, "123456789012345678901234567890123456", e.bal(c, d2))
	require.NoError(t, e.send(b, a, coin(d3, "1000000000000000000053454")))
	require.Equal(t, "1000000000000000000053454", e.bal(a, d3))
	require.Equal(t, "0", e.bal(b, d3))
	checkInvariant()
}

// A MsgSend with several denoms in one message is all-or-nothing.
func TestBigAmounts_BankSendMultiDenomAtomic(t *testing.T) {
	e := newEnv(t)
	a, b := e.addr(0), e.addr(1)

	d2 := e.createToken(a, "ATOMTWO", "999999999999999999999999999999999999", 18)
	d3 := e.createToken(a, "ATOMTHREE", "1000000000000000000053454", 6)
	e.fund(a, bondDenom, pow10(34))
	ufctA := e.bal(a, bondDenom)

	// the second coin exceeds the balance: nothing at all moves
	err := e.send(a, b, coin(d2, "5"), coin(d3, "1000000000000000000053455"), coin(bondDenom, "7"))
	require.ErrorIs(t, err, sdkerrors.ErrInsufficientFunds)
	require.Equal(t, "999999999999999999999999999999999999", e.bal(a, d2))
	require.Equal(t, "0", e.bal(b, d2))
	require.Equal(t, "1000000000000000000053454", e.bal(a, d3))
	require.Equal(t, ufctA, e.bal(a, bondDenom))
	require.Equal(t, sdk.DefaultPowerReduction.MulRaw(100_000_000).String(), e.bal(b, bondDenom))

	// and the same message with valid amounts moves all the denoms exactly
	require.NoError(t, e.send(a, b,
		coin(d2, "999999999999999999999999999999999999"),
		coin(d3, "1000000000000000000053454"),
		coin(bondDenom, bigSub(ufctA, "1"))))
	require.Equal(t, "0", e.bal(a, d2))
	require.Equal(t, "0", e.bal(a, d3))
	require.Equal(t, "1", e.bal(a, bondDenom))
	require.Equal(t, "999999999999999999999999999999999999", e.bal(b, d2))
	require.Equal(t, "1000000000000000000053454", e.bal(b, d3))
	require.Equal(t, bigAdd(sdk.DefaultPowerReduction.MulRaw(100_000_000).String(), bigSub(ufctA, "1")), e.bal(b, bondDenom))
}

func TestBigAmounts_MultiSend(t *testing.T) {
	e := newEnv(t)
	a, b, c := e.addr(0), e.addr(1), e.addr(2)

	d1 := e.createToken(a, "MULTIONE", maxUint256(), 18)
	d2 := e.createToken(a, "MULTITWO", "999999999999999999999999999999999999", 18)
	e.fund(a, bondDenom, pow10(34))
	ufctA := e.bal(a, bondDenom)
	ufctB := e.bal(b, bondDenom)
	ufctC := e.bal(c, bondDenom)

	half1 := "57896044618658097711785492504343953926634992332820282019728792003956564819968" // 2^255
	rest1 := bigSub(maxUint256(), half1)                                                     // 2^255 - 1

	in := banktypes.Input{
		Address: a.String(),
		Coins: sdk.NewCoins(
			coin(d1, maxUint256()),
			coin(d2, "999999999999999999999999999999999999"),
			coin(bondDenom, pow10(34)),
		),
	}
	outs := []banktypes.Output{
		{Address: b.String(), Coins: sdk.NewCoins(coin(d1, half1), coin(d2, "1"), coin(bondDenom, pow10(33)))},
		{Address: c.String(), Coins: sdk.NewCoins(coin(d1, rest1), coin(d2, "999999999999999999999999999999999998"), coin(bondDenom, bigSub(pow10(34), pow10(33))))},
	}
	require.NoError(t, e.exec(banktypes.NewMsgMultiSend(in, outs)))

	require.Equal(t, "0", e.bal(a, d1))
	require.Equal(t, "0", e.bal(a, d2))
	require.Equal(t, bigSub(ufctA, pow10(34)), e.bal(a, bondDenom))
	require.Equal(t, half1, e.bal(b, d1))
	require.Equal(t, "1", e.bal(b, d2))
	require.Equal(t, bigAdd(ufctB, pow10(33)), e.bal(b, bondDenom))
	require.Equal(t, rest1, e.bal(c, d1))
	require.Equal(t, "999999999999999999999999999999999998", e.bal(c, d2))
	require.Equal(t, bigAdd(ufctC, bigSub(pow10(34), pow10(33))), e.bal(c, bondDenom))
	require.Equal(t, maxUint256(), e.supply(d1))
	require.Equal(t, "999999999999999999999999999999999999", e.supply(d2))

	// inputs != outputs by one unit in the last digit: rejected, no changes
	in2 := banktypes.Input{Address: b.String(), Coins: sdk.NewCoins(coin(d1, half1))}
	bad := []banktypes.Output{
		{Address: a.String(), Coins: sdk.NewCoins(coin(d1, bigSub(half1, "1")))},
	}
	require.ErrorContains(t, e.exec(banktypes.NewMsgMultiSend(in2, bad)), "sum inputs != sum outputs")
	bad[0].Coins = sdk.NewCoins(coin(d1, bigAdd(half1, "1")))
	require.ErrorContains(t, e.exec(banktypes.NewMsgMultiSend(in2, bad)), "sum inputs != sum outputs")
	require.Equal(t, half1, e.bal(b, d1))
	require.Equal(t, "0", e.bal(a, d1))

	// the input does not hold enough
	in3 := banktypes.Input{Address: b.String(), Coins: sdk.NewCoins(coin(d1, bigAdd(half1, "1")))}
	out3 := []banktypes.Output{{Address: a.String(), Coins: sdk.NewCoins(coin(d1, bigAdd(half1, "1")))}}
	require.ErrorIs(t, e.exec(banktypes.NewMsgMultiSend(in3, out3)), sdkerrors.ErrInsufficientFunds)
	require.Equal(t, half1, e.bal(b, d1))

	// balanced one-to-many exchange back in the other direction
	in4 := banktypes.Input{Address: c.String(), Coins: sdk.NewCoins(coin(d1, rest1))}
	out4 := []banktypes.Output{
		{Address: a.String(), Coins: sdk.NewCoins(coin(d1, "1"))},
		{Address: b.String(), Coins: sdk.NewCoins(coin(d1, bigSub(rest1, "1")))},
	}
	require.NoError(t, e.exec(banktypes.NewMsgMultiSend(in4, out4)))
	require.Equal(t, "1", e.bal(a, d1))
	require.Equal(t, bigSub(maxUint256(), "1"), e.bal(b, d1))
	require.Equal(t, "0", e.bal(c, d1))
	require.Equal(t, maxUint256(), e.supply(d1))
}
