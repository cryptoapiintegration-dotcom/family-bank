package types_test

import (
	"testing"

	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/firmachain/firmachain/x/token/types"
)

func validToken(t *testing.T) types.TokenData {
	owner := sdk.AccAddress([]byte("owner_______________")).String()
	return types.TokenData{TokenID: "ugame", Name: "Game", Symbol: "GAME", Decimal: 6, Owner: owner}
}

func TestGenesisValidate(t *testing.T) {
	ok := validToken(t)
	require.NoError(t, types.DefaultGenesis().Validate())
	require.NoError(t, (&types.GenesisState{TokenDataList: []types.TokenData{ok}}).Validate())

	mut := func(f func(*types.TokenData)) types.GenesisState {
		d := validToken(t)
		f(&d)
		return types.GenesisState{TokenDataList: []types.TokenData{d}}
	}

	bad := map[string]types.GenesisState{
		"decimal 37":                  mut(func(d *types.TokenData) { d.Decimal = 37 }),
		"short symbol":                mut(func(d *types.TokenData) { d.Symbol = "GA"; d.TokenID = "uga" }),
		"digit first, decimal 0":      mut(func(d *types.TokenData) { d.Symbol = "1abc"; d.TokenID = "u1abc"; d.Decimal = 0 }),
		"underscore first, decimal 0": mut(func(d *types.TokenData) { d.Symbol = "_abc"; d.TokenID = "u_abc"; d.Decimal = 0 }),
		"long symbol":                 mut(func(d *types.TokenData) { d.Symbol = "ABCDEFGHIJKLMNOPQRSTU"; d.TokenID = "uabcdefghijklmnopqrstu" }),
		"long name":                   mut(func(d *types.TokenData) { d.Name = "123456789012345678901234567890123456789012" }),
		"empty name":                  mut(func(d *types.TokenData) { d.Name = "" }),
		"id != symbol":                mut(func(d *types.TokenData) { d.TokenID = "uother" }),
		"ufct":                        mut(func(d *types.TokenData) { d.Symbol = "fct"; d.TokenID = "ufct" }),
		"bad id chars":                mut(func(d *types.TokenData) { d.Symbol = "a b"; d.TokenID = "ua b" }),
		"bad owner":                   mut(func(d *types.TokenData) { d.Owner = "nope" }),
		"empty owner":                 mut(func(d *types.TokenData) { d.Owner = "" }),
		"duplicate":                   {TokenDataList: []types.TokenData{ok, ok}},
	}
	want := map[string]string{
		"decimal 37":                  "decimal cannot exceed 36",
		"short symbol":                "Symbol name length cannot be less than 3",
		"digit first, decimal 0":      "invalid symbol",
		"underscore first, decimal 0": "invalid symbol",
		"long symbol":                 "Symbol name lengh cannot exceed 20",
		"long name":                   "Token name lengh cannot exceed 40",
		"empty name":                  "Token name cannot be empty",
		"id != symbol":                "does not match symbol",
		"ufct":                        "ufct is not supported",
		"bad id chars":                "invalid symbol",
		"bad owner":                   "invalid owner address",
		"empty owner":                 "invalid owner address",
		"duplicate":                   "duplicated index",
	}
	for name, gs := range bad {
		require.ErrorContains(t, gs.Validate(), want[name], name)
	}
}

func TestValidateTokenParamsDecimalBounds(t *testing.T) {
	require.NoError(t, types.ValidateTokenParams("ugame", "GAME", "Game", 36))
	require.ErrorContains(t, types.ValidateTokenParams("ugame", "GAME", "Game", 37), "decimal cannot exceed 36")
	require.NoError(t, types.ValidateTokenParams("ugame", "GAME", "Game", 0))
}

func TestValidateTokenParamsSymbolRuleIsDecimalIndependent(t *testing.T) {
	for _, decimal := range []uint64{0, 1, 6, 36} {
		for _, sym := range []string{"AB", "1abc", "_abc", "-abc", "a b", "A.B"} {
			err := types.ValidateTokenParams(types.TokenIDFromSymbol(sym), sym, "Name", decimal)
			if sym == "AB" {
				require.ErrorContains(t, err, "Symbol name length cannot be less than 3", "%s/%d", sym, decimal)
			} else if sym == "A.B" {
				require.ErrorContains(t, err, "only alphabet, underscore, numbers are allowed for tokenID", "%s/%d", sym, decimal)
			} else {
				require.ErrorContains(t, err, "invalid symbol", "%s/%d", sym, decimal)
			}
		}

		for _, sym := range []string{"ABC", "Abc1", "a_b", "a-b"} {
			require.NoError(t, types.ValidateTokenParams(types.TokenIDFromSymbol(sym), sym, "Name", decimal), "%s/%d", sym, decimal)
		}
	}
}
