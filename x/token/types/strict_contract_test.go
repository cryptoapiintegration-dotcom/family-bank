package types_test

import (
	"math/big"
	"strings"
	"testing"

	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/firmachain/firmachain/x/token/types"
)

func TestParseAmountStrictDecimalGrammarAndBounds(t *testing.T) {
	max := new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 256), big.NewInt(1)).String()
	valid := map[string]string{"0": "0", "1": "1", "10": "10", max: max}
	for input, want := range valid {
		got, err := types.ParseAmount(input)
		require.NoError(t, err, "input=%q", input)
		require.Equal(t, want, got.String(), "input=%q", input)
	}
	for _, input := range []string{"", "00", "010", "0x10", "+1", "-0", "-1", " 1", "1 ", "\t1", "1\n", "１２", "١", strings.Repeat("9", 10000), new(big.Int).Lsh(big.NewInt(1), 256).String()} {
		_, err := types.ParseAmount(input)
		switch {
		case input == "00" || input == "010":
			require.ErrorContains(t, err, "leading zeroes", "input=%q", input)
		case input == strings.Repeat("9", 10000) || input == new(big.Int).Lsh(big.NewInt(1), 256).String():
			require.ErrorContains(t, err, "between 0 and 2^256-1", "input=%q", input)
		default:
			require.ErrorContains(t, err, "decimal digits only", "input=%q", input)
		}
	}
}

func TestMetadataUnitsEveryAllowedExponent(t *testing.T) {
	for d := uint64(0); d <= 36; d++ {
		md := types.NewDenomMetadata("ugame", "Game", "GAME", "ipfs://game", d)
		require.NoError(t, md.Validate(), "decimal=%d", d)
		require.Equal(t, "ugame", md.Base, "decimal=%d", d)
		require.Equal(t, "Game", md.Description, "decimal=%d", d)
		require.Equal(t, "Game", md.Name, "decimal=%d", d)
		require.Equal(t, "GAME", md.Symbol, "decimal=%d", d)
		require.Equal(t, "ipfs://game", md.URI, "decimal=%d", d)
		require.Equal(t, "ugame", md.DenomUnits[0].Denom, "decimal=%d", d)
		require.Equal(t, uint32(0), md.DenomUnits[0].Exponent, "decimal=%d", d)
		if d == 0 {
			require.Equal(t, "ugame", md.Display)
			require.Len(t, md.DenomUnits, 1)
		} else {
			require.Equal(t, "game", md.Display, "decimal=%d", d)
			require.Len(t, md.DenomUnits, 2, "decimal=%d", d)
			require.Equal(t, "game", md.DenomUnits[1].Denom, "decimal=%d", d)
			require.Equal(t, uint32(d), md.DenomUnits[1].Exponent, "decimal=%d", d)
		}
	}
}

func TestEveryTokenMessageValidateBasic(t *testing.T) {
	owner := sdk.AccAddress([]byte("owner_______________")).String()
	good := []struct {
		name string
		msg  interface{ ValidateBasic() error }
	}{
		{"create", types.NewMsgCreateToken(owner, "Game", "GAME", "", math.NewInt(1), 6, true, true)},
		{"mint", types.NewMsgMint(owner, "ugame", math.NewInt(1), owner)},
		{"burn", types.NewMsgBurn(owner, "ugame", math.NewInt(1))},
		{"uri", types.NewMsgUpdateTokenURI(owner, "ugame", "ipfs://x")},
	}
	for _, tc := range good {
		require.NoError(t, tc.msg.ValidateBasic(), "message=%s", tc.name)
	}
	invalid := []struct {
		name string
		msg  interface{ ValidateBasic() error }
	}{
		{"create/owner", types.NewMsgCreateToken("bad", "Game", "GAME", "", math.NewInt(1), 6, true, true)},
		{"create/zero", types.NewMsgCreateToken(owner, "Game", "GAME", "", math.ZeroInt(), 6, true, true)},
		{"create/negative", types.NewMsgCreateToken(owner, "Game", "GAME", "", math.NewInt(-1), 6, true, true)},
		{"create/decimal", types.NewMsgCreateToken(owner, "Game", "GAME", "", math.NewInt(1), 37, true, true)},
		{"create/symbol", types.NewMsgCreateToken(owner, "Game", "1abc", "", math.NewInt(1), 6, true, true)},
		{"mint/owner", types.NewMsgMint("bad", "ugame", math.NewInt(1), owner)},
		{"mint/zero", types.NewMsgMint(owner, "ugame", math.ZeroInt(), owner)},
		{"mint/negative", types.NewMsgMint(owner, "ugame", math.NewInt(-1), owner)},
		{"burn/owner", types.NewMsgBurn("bad", "ugame", math.NewInt(1))},
		{"burn/zero", types.NewMsgBurn(owner, "ugame", math.ZeroInt())},
		{"burn/negative", types.NewMsgBurn(owner, "ugame", math.NewInt(-1))},
		{"uri/owner", types.NewMsgUpdateTokenURI("bad", "ugame", "x")},
	}
	for _, tc := range invalid {
		want := "amount must be a positive integer"
		switch tc.name {
		case "create/owner", "mint/owner", "burn/owner", "uri/owner":
			want = "invalid owner address"
		case "create/zero", "create/negative":
			want = "totalSupply must be a positive integer"
		case "create/decimal":
			want = "decimal cannot exceed 36"
		case "create/symbol":
			want = "invalid symbol"
		}
		require.ErrorContains(t, tc.msg.ValidateBasic(), want, "message=%s", tc.name)
	}
}
