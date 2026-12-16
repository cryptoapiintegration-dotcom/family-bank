package app

import (
	"encoding/json"

	"cosmossdk.io/math"

	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/x/bank"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/cosmos/cosmos-sdk/x/staking"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"

	appparams "github.com/firmachain/firmachain/app/params"
)

// The genesis state of the blockchain is represented here as a map of raw json
// messages key'd by a identifier string.
// The identifier is used to determine which module genesis information belongs
// to so it may be appropriately routed during init chain.
// Within this application default genesis information is retrieved from
// the ModuleBasicManager which populates json from each BasicModule
// object provided to it during init.
type GenesisState map[string]json.RawMessage

// NewDefaultGenesisState generates the default state for the application.
func (app *App) NewDefaultGenesisState(cdc codec.JSONCodec) GenesisState {
	return app.mbm.DefaultGenesis(cdc)
}

// UfctDenomMetadata is the bank metadata of the native coin.
func UfctDenomMetadata() banktypes.Metadata {
	return banktypes.Metadata{
		Description: "The native staking and fee token of FirmaChain",
		DenomUnits: []*banktypes.DenomUnit{
			{Denom: appparams.BaseCoinUnit, Exponent: 0},
			{Denom: appparams.HumanCoinUnit, Exponent: appparams.HumanCoinExponent},
		},
		Base:    appparams.BaseCoinUnit,
		Display: appparams.HumanCoinUnit,
		Name:    "FirmaChain",
		Symbol:  "FCT",
	}
}

// bankModuleBasic adds the native coin metadata to the default bank genesis.
type bankModuleBasic struct {
	bank.AppModuleBasic
}

func (b bankModuleBasic) DefaultGenesis(cdc codec.JSONCodec) json.RawMessage {
	genesis := banktypes.DefaultGenesisState()
	genesis.DenomMetadata = []banktypes.Metadata{UfctDenomMetadata()}

	return cdc.MustMarshalJSON(genesis)
}

// stakingModuleBasic explicitly allows validators with zero commission in new chains.
type stakingModuleBasic struct {
	staking.AppModuleBasic
}

func (s stakingModuleBasic) DefaultGenesis(cdc codec.JSONCodec) json.RawMessage {
	genesis := stakingtypes.DefaultGenesisState()
	genesis.Params.MinCommissionRate = math.LegacyZeroDec()
	return cdc.MustMarshalJSON(genesis)
}
