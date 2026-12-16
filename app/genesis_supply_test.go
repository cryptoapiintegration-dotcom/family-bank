package app_test

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"

	"cosmossdk.io/log"
	"cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	tmtypes "github.com/cometbft/cometbft/types"
	dbm "github.com/cosmos/cosmos-db"
	"github.com/cosmos/cosmos-sdk/baseapp"
	"github.com/cosmos/cosmos-sdk/client/flags"
	simtestutil "github.com/cosmos/cosmos-sdk/testutil/sims"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	minttypes "github.com/cosmos/cosmos-sdk/x/mint/types"
	"github.com/stretchr/testify/require"

	"github.com/firmachain/firmachain/app"
	"github.com/firmachain/firmachain/app/apptesting"
)

func TestInitChainRejectsBondSupplyAboveConsensusLimit(t *testing.T) {
	// SetupApp initializes the process-global SDK Bech32 configuration once.
	_, _, _ = apptesting.SetupApp(t, "cap-preflight", bondDenom)
	a := app.New(log.NewNopLogger(), dbm.NewMemDB(), nil, true,
		simtestutil.AppOptionsMap{flags.FlagHome: t.TempDir()}, nil, baseapp.SetChainID("cap-test"))
	genesis := a.NewDefaultGenesisState(a.AppCodec())
	var bank banktypes.GenesisState
	a.AppCodec().MustUnmarshalJSON(genesis[banktypes.ModuleName], &bank)
	cap := math.NewInt(tmtypes.MaxTotalVotingPower).Mul(sdk.DefaultPowerReduction)
	bank.Supply = sdk.NewCoins(sdk.NewCoin(bondDenom, cap.AddRaw(1)))
	bank.Balances = []banktypes.Balance{{
		Address: sdk.AccAddress(bytes.Repeat([]byte{1}, 20)).String(), Coins: bank.Supply,
	}}
	genesis[banktypes.ModuleName] = a.AppCodec().MustMarshalJSON(&bank)
	state, err := json.Marshal(genesis)
	require.NoError(t, err)
	_, err = a.InitChain(&abci.RequestInitChain{
		ChainId: "cap-test", Time: time.Now(), InitialHeight: 1,
		ConsensusParams: apptesting.DefaultConsensusParams, AppStateBytes: state,
	})
	require.ErrorContains(t, err, "ufct genesis supply exceeds consensus power limit")
}

func TestMintDoesNotExceedBondSupplyLimit(t *testing.T) {
	a, ctx, accounts := apptesting.SetupApp(t, "mint-cap", bondDenom)
	cap := math.NewInt(tmtypes.MaxTotalVotingPower).Mul(sdk.DefaultPowerReduction)
	current := a.AppKeepers.BankKeeper.GetSupply(ctx, bondDenom).Amount
	apptesting.MustFundAccount(a, ctx, accounts[0].Address, bondDenom, cap.Sub(current).SubRaw(1))
	_, err := a.FinalizeBlock(&abci.RequestFinalizeBlock{Height: 1, Time: ctx.BlockTime()})
	require.NoError(t, err)
	_, err = a.Commit()
	require.NoError(t, err)
	post := a.BaseApp.NewUncachedContext(false, ctx.BlockHeader())
	supply := a.AppKeepers.BankKeeper.GetSupply(post, bondDenom).Amount
	require.True(t, supply.LTE(cap), "mint raised ufct supply from %s above %s to %s", cap.SubRaw(1), cap, supply)
}

func TestBankRejectsUfctMintAboveSupplyLimit(t *testing.T) {
	a, ctx, accounts := apptesting.SetupApp(t, "bank-cap", bondDenom)
	cap := math.NewInt(tmtypes.MaxTotalVotingPower).Mul(sdk.DefaultPowerReduction)
	current := a.AppKeepers.BankKeeper.GetSupply(ctx, bondDenom).Amount
	apptesting.MustFundAccount(a, ctx, accounts[0].Address, bondDenom, cap.Sub(current).SubRaw(1))
	err := a.AppKeepers.BankKeeper.MintCoins(ctx, minttypes.ModuleName, sdk.NewCoins(coin(bondDenom, "2")))
	require.ErrorContains(t, err, "ufct supply exceeds consensus power limit")
	require.Equal(t, cap.SubRaw(1).String(), a.AppKeepers.BankKeeper.GetSupply(ctx, bondDenom).Amount.String())
}
