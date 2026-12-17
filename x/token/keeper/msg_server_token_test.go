package keeper_test

import (
	storetypes "cosmossdk.io/store/types"
	"fmt"
	"testing"

	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/stretchr/testify/require"

	"github.com/firmachain/firmachain/x/token/types"
)

func requirePanicContains(t *testing.T, want string, run func()) {
	t.Helper()
	defer func() {
		got := recover()
		require.NotNil(t, got, "expected genesis validation panic")
		require.Contains(t, fmt.Sprint(got), want)
	}()
	run()
}

func TestCreateTokenDecimalLimit(t *testing.T) {
	ctx, _, ms, owner := setup(t)

	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Dec", "dec37", "uri", math.NewInt(1), 37, true, true))
	require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
	require.ErrorContains(t, err, "decimal cannot exceed 36")

	_, err = ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Dec", "dec36", "uri", math.NewInt(1), 36, true, true))
	require.NoError(t, err)
}

func TestCreateTokenSymbolTooShort(t *testing.T) {
	ctx, _, ms, owner := setup(t)

	require.NotPanics(t, func() {
		_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "One", "xy", "uri", math.NewInt(1), 6, true, true))
		require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
		require.ErrorContains(t, err, "Symbol name length cannot be less than 3")
	})

	// symbol that makes an invalid denom ("u" + "1.." is fine, but a space is not)
	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Bad", "a b", "uri", math.NewInt(1), 6, true, true))
	require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
	require.ErrorContains(t, err, "invalid symbol")

	// the display unit (lowercase symbol) must be a valid denom too
	_, err = ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Bad", "1ab", "uri", math.NewInt(1), 6, true, true))
	require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
	require.ErrorContains(t, err, "invalid symbol")
}

func TestCreateTokenSetsDenomMetadata(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	bk := s.App.AppKeepers.BankKeeper

	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Game Token", "GAME", "ipfs://x", math.NewInt(1000), 9, true, true))
	require.NoError(t, err)

	md, found := bk.GetDenomMetaData(ctx, "ugame")
	require.True(t, found)
	require.NoError(t, md.Validate())
	require.Equal(t, "ugame", md.Base)
	require.Equal(t, "game", md.Display)
	require.Equal(t, "Game Token", md.Name)
	require.Equal(t, "GAME", md.Symbol)
	require.Equal(t, "ipfs://x", md.URI)
	require.Len(t, md.DenomUnits, 2)
	require.Equal(t, uint32(0), md.DenomUnits[0].Exponent)
	require.Equal(t, "game", md.DenomUnits[1].Denom)
	require.Equal(t, uint32(9), md.DenomUnits[1].Exponent)

	// decimal 0: a single unit, display == base
	_, err = ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Zero", "zero", "uri", math.NewInt(1), 0, true, true))
	require.NoError(t, err)
	md, found = bk.GetDenomMetaData(ctx, "uzero")
	require.True(t, found)
	require.NoError(t, md.Validate())
	require.Len(t, md.DenomUnits, 1)
	require.Equal(t, "uzero", md.Display)

	// the uri is kept in sync
	_, err = ms.UpdateTokenURI(ctx, types.NewMsgUpdateTokenURI(owner, "uzero", "new-uri"))
	require.NoError(t, err)
	md, _ = bk.GetDenomMetaData(ctx, "uzero")
	require.Equal(t, "new-uri", md.URI)
}

func TestSupplyFromBankAndMintAfterFullBurn(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	bk := s.App.AppKeepers.BankKeeper
	tk := s.App.AppKeepers.TokenKeeper

	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Burn", "burn", "uri", math.NewInt(100), 6, true, true))
	require.NoError(t, err)

	_, err = ms.Mint(ctx, types.NewMsgMint(owner, "uburn", math.NewInt(50), owner))
	require.NoError(t, err)
	require.Equal(t, math.NewInt(150), bk.GetSupply(ctx, "uburn").Amount)

	res, err := tk.TokenData(ctx, &types.QueryGetTokenDataRequest{TokenID: "uburn"})
	require.NoError(t, err)
	require.Equal(t, math.NewInt(150), res.TotalSupply)

	_, err = ms.Burn(ctx, types.NewMsgBurn(owner, "uburn", math.NewInt(150)))
	require.NoError(t, err)
	require.True(t, bk.GetSupply(ctx, "uburn").Amount.IsZero())

	all, err := tk.TokenDataAll(ctx, &types.QueryAllTokenDataRequest{})
	require.NoError(t, err)
	require.Len(t, all.TotalSupplies, 1)
	require.Equal(t, "uburn", all.TotalSupplies[0].TokenID)
	require.True(t, all.TotalSupplies[0].TotalSupply.IsZero())

	// supply is zero, but the token is still usable
	_, err = ms.Mint(ctx, types.NewMsgMint(owner, "uburn", math.NewInt(7), owner))
	require.NoError(t, err)
	require.Equal(t, math.NewInt(7), bk.GetSupply(ctx, "uburn").Amount)
	_, err = ms.Burn(ctx, types.NewMsgBurn(owner, "uburn", math.NewInt(7)))
	require.NoError(t, err)

	// burning more than the owner holds still fails
	_, err = ms.Burn(ctx, types.NewMsgBurn(owner, "uburn", math.NewInt(1)))
	require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
	require.ErrorContains(t, err, "account balance is not enough to burn")
}

func TestInitGenesisRequiresBankMetadata(t *testing.T) {
	ctx, s, _, owner := setup(t)
	tk := s.App.AppKeepers.TokenKeeper
	bk := s.App.AppKeepers.BankKeeper

	td := types.TokenData{TokenID: "ugen", Name: "Gen", Symbol: "GEN", Decimal: 6, Owner: owner}
	gs := types.GenesisState{TokenDataList: []types.TokenData{td}}

	requirePanicContains(t, "denom metadata of token ugen is not set", func() { tk.InitGenesis(ctx, gs) })

	bk.SetDenomMetaData(ctx, types.NewDenomMetadata("ugen", "Gen", "GEN", "", 6))
	require.NotPanics(t, func() { tk.InitGenesis(ctx, gs) })
	got, found := tk.GetTokenData(ctx, "ugen")
	require.True(t, found)
	require.Equal(t, td, got)

	// a token without supply is valid
	require.True(t, bk.GetSupply(ctx, "ugen").Amount.IsZero())

	bad := types.GenesisState{TokenDataList: []types.TokenData{{TokenID: "ugen", Name: "Gen", Symbol: "GEN", Decimal: 37, Owner: owner}}}
	requirePanicContains(t, "decimal cannot exceed 36", func() { tk.InitGenesis(ctx, bad) })
}

func TestCreateTokenRejectsPreexistingBankDenom(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	bk := s.App.AppKeepers.BankKeeper
	tk := s.App.AppKeepers.TokenKeeper

	// supply without metadata
	require.NoError(t, bk.MintCoins(ctx, types.ModuleName, sdk.NewCoins(sdk.NewCoin("usupply", math.NewInt(5)))))
	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Supply", "supply", "uri", math.NewInt(1), 6, true, true))
	require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
	require.ErrorContains(t, err, "bank supply of usupply is not zero")
	require.Equal(t, math.NewInt(5), bk.GetSupply(ctx, "usupply").Amount)
	_, found := tk.GetTokenData(ctx, "usupply")
	require.False(t, found)
	_, found = bk.GetDenomMetaData(ctx, "usupply")
	require.False(t, found)

	// metadata without token data and without supply
	bk.SetDenomMetaData(ctx, types.NewDenomMetadata("umeta", "Meta", "meta", "", 6))
	_, err = ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Meta", "meta", "uri", math.NewInt(1), 6, true, true))
	require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
	require.ErrorContains(t, err, "bank denom metadata of umeta already exists")
	_, found = tk.GetTokenData(ctx, "umeta")
	require.False(t, found)
	require.True(t, bk.GetSupply(ctx, "umeta").Amount.IsZero())

	// display of the new token (lower(symbol)) equals the base of a foreign metadata
	bk.SetDenomMetaData(ctx, banktypes.Metadata{
		DenomUnits: []*banktypes.DenomUnit{{Denom: "uabc", Exponent: 0}},
		Base:       "uabc", Display: "uabc", Name: "Foreign", Symbol: "ABC",
	})
	tk.InitGenesis(ctx, *types.DefaultGenesis())
	_, err = ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Clash", "UABC", "uri", math.NewInt(1), 6, true, true))
	require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
	require.ErrorContains(t, err, "collides with bank metadata name")
	_, found = tk.GetTokenData(ctx, "uuabc")
	require.False(t, found)
	_, found = bk.GetDenomMetaData(ctx, "uuabc")
	require.False(t, found)
}

func TestInitGenesisChecksBankMetadata(t *testing.T) {
	ctx, s, _, owner := setup(t)
	tk := s.App.AppKeepers.TokenKeeper
	bk := s.App.AppKeepers.BankKeeper

	td := types.TokenData{TokenID: "ugen", Name: "Gen", Symbol: "GEN", Decimal: 6, Owner: owner}
	gs := types.GenesisState{TokenDataList: []types.TokenData{td}}

	good := types.NewDenomMetadata("ugen", "Gen", "GEN", "", 6)

	badSymbol := good
	badSymbol.Symbol = "OTHER"
	badExp := types.NewDenomMetadata("ugen", "Gen", "GEN", "", 9)
	badDisplay := good
	badDisplay.Display = "ugen"
	badBase := good
	badBase.Base = "ugenx"
	badBase.Symbol = "OTHER"
	badBase.Display = "other"
	badBase.DenomUnits = []*banktypes.DenomUnit{{Denom: "ugenx", Exponent: 0}, {Denom: "other", Exponent: 6}}

	cases := []struct {
		name      string
		md        banktypes.Metadata
		wantPanic string
	}{
		{name: "symbol", md: badSymbol, wantPanic: "bank metadata of token ugen does not match token metadata"},
		{name: "exponent", md: badExp, wantPanic: "bank metadata of token ugen does not match token metadata"},
		{name: "display", md: badDisplay, wantPanic: "bank metadata of token ugen does not match token metadata"},
		{name: "base", md: badBase, wantPanic: "denom metadata of token ugen is not set in the bank genesis"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			caseCtx, _ := ctx.CacheContext()
			bk.SetDenomMetaData(caseCtx, tc.md)
			requirePanicContains(t, tc.wantPanic, func() { tk.InitGenesis(caseCtx, gs) })
		})
	}

	bk.SetDenomMetaData(ctx, good)
	require.NotPanics(t, func() { tk.InitGenesis(ctx, gs) })
}

func TestInitGenesisRejectsEveryBankMetadataMismatch(t *testing.T) {
	changes := map[string]func(*banktypes.Metadata){
		"name":         func(md *banktypes.Metadata) { md.Name = "Other Name" },
		"description":  func(md *banktypes.Metadata) { md.Description = "Other description" },
		"uri":          func(md *banktypes.Metadata) { md.URI = "ipfs://other" },
		"base":         func(md *banktypes.Metadata) { md.Base = "uother" },
		"display":      func(md *banktypes.Metadata) { md.Display = "other" },
		"symbol":       func(md *banktypes.Metadata) { md.Symbol = "OTHER" },
		"base unit":    func(md *banktypes.Metadata) { md.DenomUnits[0].Exponent = 1 },
		"display unit": func(md *banktypes.Metadata) { md.DenomUnits[1].Exponent = 9 },
		"extra unit": func(md *banktypes.Metadata) {
			md.DenomUnits = append(md.DenomUnits, &banktypes.DenomUnit{Denom: "extra", Exponent: 12})
		},
	}
	for name, change := range changes {
		t.Run(name, func(t *testing.T) {
			ctx, s, _, owner := setup(t)
			tk := s.App.AppKeepers.TokenKeeper
			bk := s.App.AppKeepers.BankKeeper
			td := types.TokenData{TokenID: "ugen", Name: "Expected Name", Symbol: "GEN", TokenURI: "ipfs://expected", Decimal: 6, Owner: owner}
			gs := types.GenesisState{TokenDataList: []types.TokenData{td}}
			md := types.NewDenomMetadata(td.TokenID, td.Name, td.Symbol, td.TokenURI, td.Decimal)
			change(&md)
			bk.SetDenomMetaData(ctx, md)
			want := "bank metadata of token ugen does not match token metadata"
			if name == "base" {
				want = "denom metadata of token ugen is not set"
			}
			requirePanicContains(t, want, func() { tk.InitGenesis(ctx, gs) })
		})
	}
}

func TestTokenMetadataNamespaceCollisions(t *testing.T) {
	for _, name := range []string{"game", "GaMe", "ugame", "UGAME"} {
		for _, field := range []string{"base", "display", "symbol", "unit"} {
			t.Run(field+"/"+name, func(t *testing.T) {
				ctx, s, ms, owner := setup(t)
				bk := s.App.AppKeepers.BankKeeper
				md := types.NewDenomMetadata("uatom", "Atom", "ATOM", "", 6)
				switch field {
				case "base":
					md.Base = name
				case "display":
					md.Display = name
				case "symbol":
					md.Symbol = name
				case "unit":
					md.DenomUnits = append(md.DenomUnits, &banktypes.DenomUnit{Denom: name, Exponent: 9})
				}
				bk.SetDenomMetaData(ctx, md)
				s.App.AppKeepers.TokenKeeper.InitGenesis(ctx, *types.DefaultGenesis())
				_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Game", "GAME", "", math.NewInt(1), 6, true, true))
				require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
				if md.Base == "ugame" {
					require.ErrorContains(t, err, "bank denom metadata of ugame already exists")
				} else {
					require.ErrorContains(t, err, "collides with bank metadata name")
				}
				if md.Base == "ugame" {
					return
				} // Own entry is checked separately during genesis.
				bk.SetDenomMetaData(ctx, types.NewDenomMetadata("ugame", "Game", "GAME", "", 6))
				gs := types.GenesisState{TokenDataList: []types.TokenData{{TokenID: "ugame", Name: "Game", Symbol: "GAME", Decimal: 6, Owner: owner}}}
				requirePanicContains(t, "collides with bank metadata name", func() { s.App.AppKeepers.TokenKeeper.InitGenesis(ctx, gs) })
			})
		}
	}
}

func TestTokenRejectsForeignGameMetadata(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	bk := s.App.AppKeepers.BankKeeper
	foreign := types.NewDenomMetadata("uatom", "Atom", "GAME", "", 6)
	require.NoError(t, foreign.Validate())
	bk.SetDenomMetaData(ctx, foreign)
	s.App.AppKeepers.TokenKeeper.InitGenesis(ctx, *types.DefaultGenesis())
	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Game", "GAME", "", math.NewInt(1), 6, true, true))
	require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
	require.ErrorContains(t, err, "collides with bank metadata name")
	bk.SetDenomMetaData(ctx, types.NewDenomMetadata("ugame", "Game", "GAME", "", 6))
	gs := types.GenesisState{TokenDataList: []types.TokenData{{TokenID: "ugame", Name: "Game", Symbol: "GAME", Decimal: 6, Owner: owner}}}
	requirePanicContains(t, "collides with bank metadata name", func() { s.App.AppKeepers.TokenKeeper.InitGenesis(ctx, gs) })
}

func TestCreateTokenGasIndependentOfMetadataCount(t *testing.T) {
	measure := func(count int) uint64 {
		ctx, s, ms, owner := setup(t)
		bk := s.App.AppKeepers.BankKeeper
		for i := 0; i < count; i++ {
			symbol := fmt.Sprintf("foreign%d", i)
			bk.SetDenomMetaData(ctx, types.NewDenomMetadata("u"+symbol, symbol, symbol, "", 6))
		}
		s.App.AppKeepers.TokenKeeper.InitGenesis(ctx, *types.DefaultGenesis())
		ctx = ctx.WithGasMeter(storetypes.NewInfiniteGasMeter())
		_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Game", "GAME", "", math.NewInt(1), 6, true, true))
		require.NoError(t, err)
		return ctx.GasMeter().GasConsumed()
	}
	small, large := measure(10), measure(1000)
	t.Logf("CreateToken gas: 10 metadata=%d; 1000 metadata=%d", small, large)
	require.InDelta(t, small, large, float64(small)/100)
}

func TestMetadataIndexExportImport(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Game", "GAME", "", math.NewInt(1), 6, true, true))
	require.NoError(t, err)
	gs := s.App.AppKeepers.TokenKeeper.ExportGenesis(ctx)
	ctx2, s2, ms2, owner2 := setup(t)
	s.App.AppKeepers.BankKeeper.IterateAllDenomMetaData(ctx, func(md banktypes.Metadata) bool {
		s2.App.AppKeepers.BankKeeper.SetDenomMetaData(ctx2, md)
		return false
	})
	s2.App.AppKeepers.TokenKeeper.InitGenesis(ctx2, *gs)
	for _, pair := range []struct {
		ctx   sdk.Context
		ms    types.MsgServer
		owner string
	}{{ctx, ms, owner}, {ctx2, ms2, owner2}} {
		_, err := pair.ms.CreateToken(pair.ctx, types.NewMsgCreateToken(pair.owner, "Clash", "UGAME", "", math.NewInt(1), 6, true, true))
		require.ErrorIs(t, err, sdkerrors.ErrInvalidRequest)
		require.ErrorContains(t, err, "collides with bank metadata name")
	}
}
