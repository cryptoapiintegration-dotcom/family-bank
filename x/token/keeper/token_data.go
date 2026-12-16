package keeper

import (
	"encoding/binary"
	"strings"
	"unicode"

	errorsmod "cosmossdk.io/errors"
	"cosmossdk.io/store/prefix"
	storetypes "cosmossdk.io/store/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/firmachain/firmachain/x/token/types"
)

// CheckCommonError validates the immutable token parameters, see types.ValidateTokenParams.
func (k Keeper) CheckCommonError(tokenID string, symbol string, name string, decimal uint64) error {
	return types.ValidateTokenParams(tokenID, symbol, name, decimal)
}

// RemoveTokenData removes a tokenData from the store
func (k Keeper) RemoveTokenData(
	ctx sdk.Context,
	tokenID string,

) {
	store := prefix.NewStore(ctx.KVStore(k.storeKey), types.KeyPrefix(types.TokenDataKeyPrefix))
	store.Delete(types.TokenDataKey(
		tokenID,
	))
}

// SetTokenData set a specific tokenData in the store from its index
func (k Keeper) SetTokenData(ctx sdk.Context, tokenData types.TokenData) {
	store := prefix.NewStore(ctx.KVStore(k.storeKey), types.KeyPrefix(types.TokenDataKeyPrefix))
	b := k.cdc.MustMarshal(&tokenData)
	store.Set(types.TokenDataKey(tokenData.TokenID), b)

	k.SetTokenDataToAccount(ctx, tokenData)
}

func (k Keeper) SetTokenDataToAccount(ctx sdk.Context, tokenData types.TokenData) {
	store := prefix.NewStore(ctx.KVStore(k.storeKey), types.KeyPrefix(types.OwnerOfTokenKey))
	accountStore := prefix.NewStore(store, []byte(tokenData.Owner))

	accountStore.Set([]byte(tokenData.TokenID), GetBytesFromUInt64(1))
}

// GetTokenData returns a tokenData from its index
func (k Keeper) GetTokenData(
	ctx sdk.Context,
	tokenID string,

) (val types.TokenData, found bool) {
	store := prefix.NewStore(ctx.KVStore(k.storeKey), types.KeyPrefix(types.TokenDataKeyPrefix))

	b := store.Get(types.TokenDataKey(
		tokenID,
	))
	if b == nil {
		return val, false
	}

	k.cdc.MustUnmarshal(b, &val)
	return val, true
}

// GetAllTokenData returns all tokenData
func (k Keeper) GetAllTokenData(ctx sdk.Context) (list []types.TokenData) {
	store := prefix.NewStore(ctx.KVStore(k.storeKey), types.KeyPrefix(types.TokenDataKeyPrefix))
	iterator := storetypes.KVStorePrefixIterator(store, []byte{})

	defer iterator.Close()

	for ; iterator.Valid(); iterator.Next() {
		var val types.TokenData
		k.cdc.MustUnmarshal(iterator.Value(), &val)
		list = append(list, val)
	}

	return
}

// GetBytesFromUInt64 returns the byte representation of the Uint64
func GetBytesFromUInt64(id uint64) []byte {
	bz := make([]byte, 8)
	binary.BigEndian.PutUint64(bz, id)
	return bz
}

// GetUInt64FromBytes returns uint64 format from a byte array
func GetUInt64FromBytes(bz []byte) uint64 {
	return binary.BigEndian.Uint64(bz)
}

// checkBankFree rejects existing supply and collisions with any bank metadata.
func (k Keeper) checkBankFree(ctx sdk.Context, tokenID, symbol string) error {
	if _, found := k.bankKeeper.GetDenomMetaData(ctx, tokenID); found {
		return errorsmod.Wrapf(sdkerrors.ErrInvalidRequest, "bank denom metadata of %s already exists.", tokenID)
	}

	if !k.bankKeeper.GetSupply(ctx, tokenID).Amount.IsZero() {
		return errorsmod.Wrapf(sdkerrors.ErrInvalidRequest, "bank supply of %s is not zero.", tokenID)
	}

	return k.checkMetadataFree(ctx, tokenID, symbol, "")
}

// metadataNameKey canonicalizes Unicode simple-fold equivalents, matching EqualFold.
func metadataNameKey(name string) []byte {
	return []byte(strings.Map(func(r rune) rune {
		key := r
		for next := unicode.SimpleFold(r); next != r; next = unicode.SimpleFold(next) {
			if next < key {
				key = next
			}
		}
		return key
	}, name))
}

// reserveMetadata records the owning base; a zero byte marks multiple owners.
// Only bank genesis and CreateToken write metadata in this application.
func (k Keeper) reserveMetadata(ctx sdk.Context, md banktypes.Metadata) {
	store := prefix.NewStore(ctx.KVStore(k.storeKey), types.KeyPrefix(types.ReservedMetadataKeyPrefix))
	names := []string{md.Base, md.Display, md.Symbol}
	for _, unit := range md.DenomUnits {
		if unit != nil {
			names = append(names, unit.Denom)
		}
	}
	for _, name := range names {
		if name == "" {
			continue
		}
		key := metadataNameKey(name)
		owner := store.Get(key)
		if owner == nil {
			store.Set(key, []byte(md.Base))
		} else if string(owner) != md.Base {
			store.Set(key, []byte{0})
		}
	}
}

func (k Keeper) checkMetadataFree(ctx sdk.Context, tokenID, symbol, ownBase string) error {
	store := prefix.NewStore(ctx.KVStore(k.storeKey), types.KeyPrefix(types.ReservedMetadataKeyPrefix))
	for _, name := range []string{tokenID, symbol} {
		owner := store.Get(metadataNameKey(name))
		if owner != nil && (ownBase == "" || string(owner) != ownBase) {
			return errorsmod.Wrapf(sdkerrors.ErrInvalidRequest, "token %s (%s) collides with bank metadata name %q", tokenID, symbol, name)
		}
	}
	return nil
}
