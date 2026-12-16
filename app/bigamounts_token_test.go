package app_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"cosmossdk.io/math"

	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

// Scenario 1: token creation with huge supplies, exact bank supply/balance.
func TestBigAmounts_CreateToken(t *testing.T) {
	max1818 := "999999999999999999999999999999999999" // 18 integer + 18 fractional digits
	cases := []struct {
		symbol  string
		decimal uint64
		supply  string
	}{
		{"MAXEIGHTEEN", 18, max1818},
		{"FROMSPEC", 18, "1000000000000000000053454"},
		{"ONEWEI", 18, "1"},
		{"MAXUINT", 18, maxUint256()},
		{"TWOPOW255", 18, pow2(255)},
		{"TENPOW76", 18, pow10(76)},
		{"DEC0", 0, "123456789012345678901234567890"},
		{"DEC0MAX", 0, maxUint256()},
		{"DEC6", 6, "999999999999999999999999999999999999999"},
		{"DEC36", 36, "999999999999999999999999999999999999999999999999999999999999999999999999"},
		{"DEC36MAX", 36, maxUint256()},
		{"UINT64P1", 6, "18446744073709551616"},
		{"INT64P1", 6, "9223372036854775808"},
	}
	for _, c := range cases {
		t.Run(c.symbol, func(t *testing.T) {
			// Amount cases have independent namespaces (INT64P1 and UINT64P1 overlap).
			e := newEnv(t)
			owner := e.addr(0)
			denom := e.createToken(owner, c.symbol, c.supply, c.decimal)
			require.Equal(t, c.supply, e.supply(denom))
			require.Equal(t, c.supply, e.bal(owner, denom))

			// through the bank gRPC query server, as a client would see it
			sresp, err := e.bankQuery().SupplyOf(e.ctx, &banktypes.QuerySupplyOfRequest{Denom: denom})
			require.NoError(t, err)
			require.Equal(t, c.supply, sresp.Amount.Amount.String())
			bresp, err := e.bankQuery().Balance(e.ctx, &banktypes.QueryBalanceRequest{Address: owner.String(), Denom: denom})
			require.NoError(t, err)
			require.Equal(t, c.supply, bresp.Balance.Amount.String())

			md, ok := e.s.App.AppKeepers.BankKeeper.GetDenomMetaData(e.ctx, denom)
			require.True(t, ok)
			require.Equal(t, denom, md.Base)
		})
	}
}

// A supply that is not representable as math.Int cannot even be built, and
// a duplicate token creation leaves the existing token untouched.
func TestBigAmounts_CreateTokenRejects(t *testing.T) {
	e := newEnv(t)
	owner := e.addr(0)

	_, ok := math.NewIntFromString(pow2(256))
	require.False(t, ok, "2^256 does not fit math.Int")
	_, ok = math.NewIntFromString(maxUint256())
	require.True(t, ok)

	denom := e.createToken(owner, "DUPTOKEN", "12345678901234567890123", 18)
	dup := tokentypes.NewMsgCreateToken(owner.String(), "x", "DUPTOKEN", "uri", mustInt(t, "1"), 18, true, true)
	require.ErrorContains(t, e.exec(dup), "index already set")
	require.Equal(t, "12345678901234567890123", e.supply(denom))
	require.Equal(t, "12345678901234567890123", e.bal(owner, denom))
}

// Scenario 2: mint of various lengths, accumulated supply, overflow.
func TestBigAmounts_Mint(t *testing.T) {
	e := newEnv(t)
	owner, r1, r2 := e.addr(0), e.addr(1), e.addr(2)
	denom := e.createToken(owner, "MINTER", "1", 18)

	total := "1"
	bals := map[string]string{owner.String(): "1", r1.String(): "0", r2.String(): "0"}
	recips := []sdk.AccAddress{owner, r1, r2}
	for i, n := range []int{1, 9, 18, 19, 20, 36, 50, 77} {
		amt := repeatDigits(n)
		to := recips[i%3]
		require.NoError(t, e.mint(owner, denom, amt, to), "len %d", n)
		total = bigAdd(total, amt)
		bals[to.String()] = bigAdd(bals[to.String()], amt)
		require.Equal(t, total, e.supply(denom), "len %d", n)
		for _, a := range recips {
			require.Equal(t, bals[a.String()], e.bal(a, denom), "len %d", n)
		}
	}

	// bring the supply to exactly 2^256-1, then one more unit must fail
	rest := bigSub(maxUint256(), total)
	require.NoError(t, e.mint(owner, denom, rest, r2))
	require.Equal(t, maxUint256(), e.supply(denom))
	r2Bal := bigAdd(bals[r2.String()], rest)
	require.Equal(t, r2Bal, e.bal(r2, denom))

	r1Bal := e.bal(r1, denom)
	require.ErrorContains(t, e.mint(owner, denom, "1", r1), "TotalSupply cannot exceed 2^256-1")
	require.Equal(t, maxUint256(), e.supply(denom))
	require.Equal(t, r1Bal, e.bal(r1, denom))
	require.Equal(t, r2Bal, e.bal(r2, denom))
	require.ErrorContains(t, e.mint(owner, denom, maxUint256(), r1), "TotalSupply cannot exceed 2^256-1")
	require.Equal(t, maxUint256(), e.supply(denom))

	// overflow from a smaller supply: 2^255 + 2^255 = 2^256 > max
	d2 := e.createToken(owner, "HALFMAX", pow2(255), 18)
	require.ErrorContains(t, e.mint(owner, d2, pow2(255), r1), "TotalSupply cannot exceed 2^256-1")
	require.Equal(t, pow2(255), e.supply(d2))
	require.Equal(t, "0", e.bal(r1, d2))
	// 2^255 - 1 still fits and reaches the exact maximum
	require.NoError(t, e.mint(owner, d2, bigSub(pow2(255), "1"), r1))
	require.Equal(t, maxUint256(), e.supply(d2))
	require.Equal(t, bigSub(pow2(255), "1"), e.bal(r1, d2))

	// only the owner can mint
	require.ErrorContains(t, e.mint(r1, d2, "1", r1), "incorrect owner")
	// zero / negative amounts are rejected
	require.ErrorContains(t, e.mint(owner, denom, "0", r1), "amount must be a positive integer")
	require.ErrorContains(t, e.mint(owner, denom, "-5", r1), "amount must be a positive integer")
}

// Scenario 3: burn.
func TestBigAmounts_Burn(t *testing.T) {
	e := newEnv(t)
	owner, r1 := e.addr(0), e.addr(1)
	start := "999999999999999999999999999999999999"
	denom := e.createToken(owner, "BURNER", start, 18)

	remaining := start
	for _, n := range []int{1, 9, 18, 19, 20, 35} {
		amt := repeatDigits(n)
		require.NoError(t, e.burn(owner, denom, amt), "len %d", n)
		remaining = bigSub(remaining, amt)
		require.Equal(t, remaining, e.supply(denom))
		require.Equal(t, remaining, e.bal(owner, denom))
	}

	// more than the balance: error, nothing changes
	require.ErrorContains(t, e.burn(owner, denom, bigAdd(remaining, "1")), "account balance is not enough to burn")
	require.Equal(t, remaining, e.supply(denom))
	require.Equal(t, remaining, e.bal(owner, denom))
	require.ErrorContains(t, e.burn(owner, denom, maxUint256()), "account balance is not enough to burn")
	require.Equal(t, remaining, e.supply(denom))

	// burn is limited by the owner's balance, not by the supply: tokens held by
	// someone else cannot be burned
	require.NoError(t, e.mint(owner, denom, "500", r1))
	require.ErrorContains(t, e.burn(owner, denom, bigAdd(remaining, "500")), "account balance is not enough to burn")
	require.Equal(t, bigAdd(remaining, "500"), e.supply(denom))
	require.Equal(t, "500", e.bal(r1, denom))

	// burn all that the owner has; the supply is then what r1 holds
	require.NoError(t, e.burn(owner, denom, remaining))
	require.Equal(t, "500", e.supply(denom))
	require.Equal(t, "0", e.bal(owner, denom))

	// the whole supply goes to zero
	require.NoError(t, e.send(r1, owner, coin(denom, "500")))
	require.NoError(t, e.burn(owner, denom, "500"))
	require.Equal(t, "0", e.supply(denom))
	require.Equal(t, "0", e.bal(owner, denom))
	require.Equal(t, "0", e.bal(r1, denom))

	// minting works again from zero, up to the maximum
	require.NoError(t, e.mint(owner, denom, maxUint256(), r1))
	require.Equal(t, maxUint256(), e.supply(denom))
	require.Equal(t, maxUint256(), e.bal(r1, denom))
	require.ErrorContains(t, e.mint(owner, denom, "1", r1), "TotalSupply cannot exceed 2^256-1")

	// and everything can be burned back through the owner
	require.NoError(t, e.send(r1, owner, coin(denom, maxUint256())))
	require.NoError(t, e.burn(owner, denom, maxUint256()))
	require.Equal(t, "0", e.supply(denom))
}
