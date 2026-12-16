package keeper_test

import (
	"testing"

	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/firmachain/firmachain/x/token/types"
)

func TestTokenAndBankGenesisRoundTripPreservesBalancesAndIndex(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	addr := s.TestAccs[0].Address
	receiver := s.TestAccs[1].Address
	owners := []string{owner, receiver.String(), s.TestAccs[2].Address.String()}
	for _, tc := range []struct {
		symbol  string
		decimal uint64
		supply  string
		owner   string
	}{
		{"ROUNDZERO", 0, "100", owners[0]},
		{"ROUNDSIX", 6, "18446744073709551616", owners[1]},
		{"ROUNDMAX", 36, "115792089237316195423570985008687907853269984665640564039457584007913129639935", owners[2]},
	} {
		_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(tc.owner, tc.symbol, tc.symbol, "ipfs://initial", mustInt(t, tc.supply), tc.decimal, true, true))
		require.NoError(t, err, "symbol=%s", tc.symbol)
	}
	_, err := ms.Mint(ctx, types.NewMsgMint(owners[1], "uroundsix", math.NewInt(11), receiver.String()))
	require.NoError(t, err)
	require.NoError(t, s.App.AppKeepers.BankKeeper.SendCoins(ctx, addr, receiver, sdk.NewCoins(sdk.NewCoin("uroundzero", math.NewInt(17)))))
	_, err = ms.Burn(ctx, types.NewMsgBurn(owner, "uroundzero", math.NewInt(3)))
	require.NoError(t, err)
	_, err = ms.UpdateTokenURI(ctx, types.NewMsgUpdateTokenURI(owners[1], "uroundsix", "ipfs://updated"))
	require.NoError(t, err)

	bankGenesis := s.App.AppKeepers.BankKeeper.ExportGenesis(ctx)
	tokenGenesis := s.App.AppKeepers.TokenKeeper.ExportGenesis(ctx)
	want := []types.TokenData{
		{Owner: owners[0], TokenID: "uroundzero", Name: "ROUNDZERO", Symbol: "ROUNDZERO", TokenURI: "ipfs://initial", Decimal: 0, Mintable: true, Burnable: true, MintSequence: 1, BurnSequence: 1},
		{Owner: owners[1], TokenID: "uroundsix", Name: "ROUNDSIX", Symbol: "ROUNDSIX", TokenURI: "ipfs://updated", Decimal: 6, Mintable: true, Burnable: true, MintSequence: 2, BurnSequence: 0},
		{Owner: owners[2], TokenID: "uroundmax", Name: "ROUNDMAX", Symbol: "ROUNDMAX", TokenURI: "ipfs://initial", Decimal: 36, Mintable: true, Burnable: true, MintSequence: 1, BurnSequence: 0},
	}
	require.ElementsMatch(t, want, tokenGenesis.TokenDataList)
	for i, ownerAddress := range owners {
		list, err := s.App.AppKeepers.TokenKeeper.GetTokenList(ctx, &types.QueryGetTokenListRequest{OwnerAddress: ownerAddress})
		require.NoError(t, err)
		require.Equal(t, []string{want[i].TokenID}, list.TokenID)
	}
	ctx2, s2, ms2, owner2 := setup(t)
	s2.App.AppKeepers.BankKeeper.InitGenesis(ctx2, bankGenesis)
	s2.App.AppKeepers.TokenKeeper.InitGenesis(ctx2, *tokenGenesis)
	require.ElementsMatch(t, want, s2.App.AppKeepers.TokenKeeper.ExportGenesis(ctx2).TokenDataList)
	for i, ownerAddress := range owners {
		list, err := s2.App.AppKeepers.TokenKeeper.GetTokenList(ctx2, &types.QueryGetTokenListRequest{OwnerAddress: ownerAddress})
		require.NoError(t, err)
		require.Equal(t, []string{want[i].TokenID}, list.TokenID)
	}
	for _, td := range tokenGenesis.TokenDataList {
		wantMeta, found := s.App.AppKeepers.BankKeeper.GetDenomMetaData(ctx, td.TokenID)
		require.True(t, found, "source metadata=%s", td.TokenID)
		gotMeta, found := s2.App.AppKeepers.BankKeeper.GetDenomMetaData(ctx2, td.TokenID)
		require.True(t, found, "import metadata=%s", td.TokenID)
		require.Equal(t, wantMeta, gotMeta, "metadata=%s", td.TokenID)
		require.Equal(t, s.App.AppKeepers.BankKeeper.GetSupply(ctx, td.TokenID).Amount.String(), s2.App.AppKeepers.BankKeeper.GetSupply(ctx2, td.TokenID).Amount.String(), "supply=%s", td.TokenID)
		for i := 0; i < 3; i++ {
			require.Equal(t, s.App.AppKeepers.BankKeeper.GetBalance(ctx, s.TestAccs[i].Address, td.TokenID).Amount.String(), s2.App.AppKeepers.BankKeeper.GetBalance(ctx2, s.TestAccs[i].Address, td.TokenID).Amount.String(), "balance=%s account=%d", td.TokenID, i)
		}
	}
	// The derived metadata-name index must be rebuilt, not merely copied.
	_, err = ms2.CreateToken(ctx2, types.NewMsgCreateToken(owner2, "Clash", "ROUNDSIX", "", math.NewInt(1), 6, true, true))
	require.ErrorContains(t, err, "index already set")
	_, err = ms2.CreateToken(ctx2, types.NewMsgCreateToken(owner2, "Clash", "UROUNDSIX", "", math.NewInt(1), 6, true, true))
	require.ErrorContains(t, err, "collides with bank metadata name")
}
