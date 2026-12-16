package keeper_test

import (
	"math/big"
	"os"
	"testing"

	"cosmossdk.io/log"
	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/firmachain/firmachain/app/apptesting"
	appparams "github.com/firmachain/firmachain/app/params"
	"github.com/firmachain/firmachain/x/token/keeper"
	"github.com/firmachain/firmachain/x/token/types"
)

func setup(t *testing.T) (sdk.Context, *apptesting.TestSuite, types.MsgServer, string) {
	s := &apptesting.TestSuite{}
	s.SetT(t)
	s.Logger = log.NewLogger(os.Stderr)
	s.ChainId = "colosseum-1"
	s.BondDenom = appparams.DefaultBondDenom
	s.App, s.Ctx, s.TestAccs = apptesting.SetupApp(t, s.ChainId, s.BondDenom)
	ms := keeper.NewMsgServerImpl(&s.App.AppKeepers.TokenKeeper)
	return s.Ctx, s, ms, s.TestAccs[0].Address.String()
}

func mustInt(t *testing.T, s string) math.Int {
	v, ok := math.NewIntFromString(s)
	require.True(t, ok)
	return v
}

func TestCreateMintBurnBeyondInt64(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	bk := s.App.AppKeepers.BankKeeper
	tk := s.App.AppKeepers.TokenKeeper
	ownerAddr := s.TestAccs[0].Address

	eth100 := math.NewIntFromUint64(100).Mul(math.NewIntWithDecimal(1, 18)) // 100 ETH in wei
	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Wei", "wei", "uri", eth100, 18, true, true))
	require.NoError(t, err)

	_, found := tk.GetTokenData(ctx, "uwei")
	require.True(t, found)
	require.Equal(t, "100000000000000000000", bk.GetSupply(ctx, "uwei").Amount.String())
	require.Equal(t, eth100, bk.GetBalance(ctx, ownerAddr, "uwei").Amount)

	// mint a number that has to be exact to the last digit
	mintAmt := mustInt(t, "1000000000000000000053454")
	_, err = ms.Mint(ctx, types.NewMsgMint(owner, "uwei", mintAmt, owner))
	require.NoError(t, err)

	require.Equal(t, "1000100000000000000053454", bk.GetSupply(ctx, "uwei").Amount.String())
	require.Equal(t, bk.GetSupply(ctx, "uwei").Amount, bk.GetBalance(ctx, ownerAddr, "uwei").Amount)

	_, err = ms.Burn(ctx, types.NewMsgBurn(owner, "uwei", mintAmt))
	require.NoError(t, err)
	require.Equal(t, eth100.String(), bk.GetSupply(ctx, "uwei").Amount.String())
}

func TestCreateNear2Pow255AndOverflow(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	bk := s.App.AppKeepers.BankKeeper

	pow255 := math.NewIntFromBigInt(new(big.Int).Lsh(big.NewInt(1), 255))
	supply := pow255.Add(math.NewInt(12345)) // ~2^255
	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Big", "big", "uri", supply, 18, true, true))
	require.NoError(t, err)

	require.Equal(t, supply.String(), bk.GetSupply(ctx, "ubig").Amount.String())
	require.Equal(t, supply, bk.GetBalance(ctx, s.TestAccs[0].Address, "ubig").Amount)

	// another ~2^255 would exceed 2^256-1: must fail cleanly, not panic
	require.NotPanics(t, func() {
		_, err = ms.Mint(ctx, types.NewMsgMint(owner, "ubig", supply, owner))
	})
	require.ErrorContains(t, err, "TotalSupply cannot exceed 2^256-1")

	require.Equal(t, supply.String(), bk.GetSupply(ctx, "ubig").Amount.String())
}

func TestNonPositiveAmountsRejected(t *testing.T) {
	ctx, _, ms, owner := setup(t)
	_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, "Z", "z", "uri", math.ZeroInt(), 6, true, true))
	require.ErrorContains(t, err, "totalSupply must be a positive integer")
	_, err = ms.Mint(ctx, types.NewMsgMint(owner, "uz", math.NewInt(-1), owner))
	require.ErrorContains(t, err, "amount must be a positive integer")
	_, err = ms.Burn(ctx, types.NewMsgBurn(owner, "uz", math.Int{}))
	require.ErrorContains(t, err, "amount must be a positive integer")
}
