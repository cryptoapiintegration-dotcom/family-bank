package keeper

import (
	"context"

	errorsmod "cosmossdk.io/errors"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/firmachain/firmachain/x/token/types"
)

func (ms msgServer) Mint(goCtx context.Context, msg *types.MsgMint) (*types.MsgMintResponse, error) {

	if err := msg.ValidateBasic(); err != nil {
		return nil, err
	}

	ctx := sdk.UnwrapSDKContext(goCtx)

	// Check if the value exists
	tokenData, isFound := ms.keeper.GetTokenData(
		ctx,
		msg.TokenID,
	)

	if !isFound {
		return nil, errorsmod.Wrap(sdkerrors.ErrKeyNotFound, "index not set")
	}

	if !tokenData.Mintable {
		return nil, errorsmod.Wrap(sdkerrors.ErrKeyNotFound, "mint is not allowed.")
	}

	err := ms.keeper.CheckCommonError(tokenData.TokenID, tokenData.Symbol, tokenData.Name, tokenData.Decimal)

	if err != nil {
		return nil, err
	}

	// Checks if the the msg owner is the same as the current owner
	if msg.Owner != tokenData.Owner {
		return nil, errorsmod.Wrap(sdkerrors.ErrUnauthorized, "incorrect owner")
	}

	// The bank supply is the single source of truth; the overflow of 2^256-1
	// is rejected before minting.
	supply := ms.keeper.bankKeeper.GetSupply(ctx, msg.TokenID).Amount
	newTotal, err := supply.SafeAdd(msg.Amount)
	if err != nil {
		return nil, errorsmod.Wrap(sdkerrors.ErrInvalidRequest, "TotalSupply cannot exceed 2^256-1")
	}

	// bank module
	newCoin := sdk.NewCoin(msg.TokenID, msg.Amount)
	err = ms.keeper.bankKeeper.MintCoins(ctx, types.ModuleName, sdk.NewCoins(newCoin))

	if err != nil {
		return nil, err
	}

	// send minted coins to receiver
	receiver, err := sdk.AccAddressFromBech32(msg.ToAddress)
	if err != nil {
		return nil, err
	}

	err = ms.keeper.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, receiver, sdk.NewCoins(newCoin))

	if err != nil {
		return nil, err
	}

	tokenData.MintSequence++

	ms.keeper.SetTokenData(ctx, tokenData)

	ctx.EventManager().EmitEvent(sdk.NewEvent(
		sdk.EventTypeMessage,
		sdk.NewAttribute("Owner", msg.Owner),
		sdk.NewAttribute("TokenID", msg.TokenID),
		sdk.NewAttribute("MintAmount", msg.Amount.String()),
		sdk.NewAttribute("TotalSupply", newTotal.String()),
	))

	return &types.MsgMintResponse{}, nil
}
