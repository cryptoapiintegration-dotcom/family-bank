package keeper

import (
	"context"
	errorsmod "cosmossdk.io/errors"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/firmachain/firmachain/x/token/types"
)

func (ms msgServer) CreateToken(goCtx context.Context, msg *types.MsgCreateToken) (*types.MsgCreateTokenResponse, error) {

	if err := msg.ValidateBasic(); err != nil {
		return nil, err
	}

	ctx := sdk.UnwrapSDKContext(goCtx)

	// ex) GAMETOKEN -> ugametoken
	tokenID := types.TokenIDFromSymbol(msg.Symbol)

	err := ms.keeper.CheckCommonError(tokenID, msg.Symbol, msg.Name, msg.Decimal)

	if err != nil {
		return nil, err
	}

	_, isFound := ms.keeper.GetTokenData(ctx, tokenID)

	if isFound {
		return nil, errorsmod.Wrap(sdkerrors.ErrInvalidRequest, "index already set")
	}

	if err := ms.keeper.checkBankFree(ctx, tokenID, msg.Symbol); err != nil {
		return nil, err
	}

	// send minted coins to receiver
	receiver, err := sdk.AccAddressFromBech32(msg.Owner)
	if err != nil {
		return nil, err
	}

	const mintSequence = 1
	const burnSequence = 0

	var tokenData = types.TokenData{
		Owner:        msg.Owner,
		TokenID:      tokenID,
		Name:         msg.Name,
		Symbol:       msg.Symbol,
		TokenURI:     msg.TokenURI,
		Decimal:      msg.Decimal,
		Mintable:     msg.Mintable,
		Burnable:     msg.Burnable,
		MintSequence: mintSequence,
		BurnSequence: burnSequence,
	}

	ms.keeper.SetTokenData(ctx, tokenData)

	metadata := types.NewDenomMetadata(tokenID, msg.Name, msg.Symbol, msg.TokenURI, msg.Decimal)
	ms.keeper.bankKeeper.SetDenomMetaData(ctx, metadata)
	ms.keeper.reserveMetadata(ctx, metadata)

	// bank module
	// mint
	newCoin := sdk.NewCoin(tokenID, msg.TotalSupply)
	err = ms.keeper.bankKeeper.MintCoins(ctx, types.ModuleName, sdk.NewCoins(newCoin))

	if err != nil {
		return nil, err
	}

	// transfer to account
	err = ms.keeper.bankKeeper.SendCoinsFromModuleToAccount(
		ctx,
		types.ModuleName,
		receiver,
		sdk.NewCoins(newCoin),
	)

	if err != nil {
		return nil, err
	}

	// write tokenID info to transaction event log
	ctx.EventManager().EmitEvent(sdk.NewEvent(
		sdk.EventTypeMessage,
		sdk.NewAttribute("Owner", msg.Owner),
		sdk.NewAttribute("TokenID", tokenID),
		sdk.NewAttribute("TokenName", msg.Name),
		sdk.NewAttribute("TokenSymbol", msg.Symbol),
	))

	return &types.MsgCreateTokenResponse{}, nil
}
