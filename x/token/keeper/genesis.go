package keeper

import (
	"cosmossdk.io/store/prefix"
	"fmt"
	"reflect"

	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/firmachain/firmachain/x/token/types"
)

// InitGenesis initializes the capability module's state from a provided genesis
// state.
//
// The bank metadata and supply of the tokens are part of the bank genesis and
// are not duplicated here. The bank module is initialized before this one, so
// the metadata of every token must already exist; a token without supply is valid.
func (k Keeper) InitGenesis(ctx sdk.Context, genState types.GenesisState) {
	if err := genState.Validate(); err != nil {
		panic(err)
	}

	// Rebuild the derived index from bank genesis in one pass. It is not exported.
	store := prefix.NewStore(ctx.KVStore(k.storeKey), types.KeyPrefix(types.ReservedMetadataKeyPrefix))
	it := store.Iterator(nil, nil)
	var keys [][]byte
	for ; it.Valid(); it.Next() {
		keys = append(keys, append([]byte(nil), it.Key()...))
	}
	it.Close()
	for _, key := range keys {
		store.Delete(key)
	}
	k.bankKeeper.IterateAllDenomMetaData(ctx, func(md banktypes.Metadata) bool {
		k.reserveMetadata(ctx, md)
		return false
	})

	// Set all the tokenData
	for _, elem := range genState.TokenDataList {
		md, found := k.bankKeeper.GetDenomMetaData(ctx, elem.TokenID)
		if !found {
			panic("denom metadata of token " + elem.TokenID + " is not set in the bank genesis")
		}

		if err := checkGenesisMetadata(elem, md); err != nil {
			panic(err)
		}

		if err := k.checkMetadataFree(ctx, elem.TokenID, elem.Symbol, elem.TokenID); err != nil {
			panic(err)
		}

		k.SetTokenData(ctx, elem)
	}
}

// ExportGenesis returns the capability module's exported genesis.
func (k Keeper) ExportGenesis(ctx sdk.Context) *types.GenesisState {
	genesis := types.DefaultGenesis()

	genesis.TokenDataList = k.GetAllTokenData(ctx)

	return genesis
}

// checkGenesisMetadata verifies that bank genesis contains exactly the
// metadata this module would have created for the token.
func checkGenesisMetadata(td types.TokenData, md banktypes.Metadata) error {
	want := types.NewDenomMetadata(td.TokenID, td.Name, td.Symbol, td.TokenURI, td.Decimal)
	if !reflect.DeepEqual(md, want) {
		return fmt.Errorf("bank metadata of token %s does not match token metadata: got %+v, expected %+v", td.TokenID, md, want)
	}
	return nil
}
