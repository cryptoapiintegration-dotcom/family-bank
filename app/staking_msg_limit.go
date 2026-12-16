package app

import (
	"context"

	"cosmossdk.io/math"
	"github.com/cometbft/cometbft/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/cosmos/cosmos-sdk/types/module"
	bankkeeper "github.com/cosmos/cosmos-sdk/x/bank/keeper"
	"github.com/cosmos/cosmos-sdk/x/staking"
	stakingkeeper "github.com/cosmos/cosmos-sdk/x/staking/keeper"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
	gogogrpc "github.com/cosmos/gogoproto/grpc"
	googlegrpc "google.golang.org/grpc"
)

// The module wrapper preserves the SDK module's query services and migrations,
// replacing only its MsgServer implementation at registration time.
type stakingLimitModule struct {
	staking.AppModule
	keeper *stakingkeeper.Keeper
	bank   bankkeeper.Keeper
}

func (m stakingLimitModule) RegisterServices(cfg module.Configurator) {
	m.AppModule.RegisterServices(stakingLimitConfigurator{
		Configurator: cfg,
		keeper:       m.keeper,
		bank:         m.bank,
	})
}

type stakingLimitConfigurator struct {
	module.Configurator
	keeper *stakingkeeper.Keeper
	bank   bankkeeper.Keeper
}

func (c stakingLimitConfigurator) MsgServer() gogogrpc.Server {
	return stakingLimitRegistrar{Server: c.Configurator.MsgServer(), keeper: c.keeper, bank: c.bank}
}

type stakingLimitRegistrar struct {
	gogogrpc.Server
	keeper *stakingkeeper.Keeper
	bank   bankkeeper.Keeper
}

func (r stakingLimitRegistrar) RegisterService(desc *googlegrpc.ServiceDesc, handler interface{}) {
	if server, ok := handler.(stakingtypes.MsgServer); ok {
		handler = stakingLimitMsgServer{MsgServer: server, keeper: r.keeper, bank: r.bank}
	}
	r.Server.RegisterService(desc, handler)
}

type stakingLimitMsgServer struct {
	stakingtypes.MsgServer
	keeper *stakingkeeper.Keeper
	bank   bankkeeper.Keeper
}

func (s stakingLimitMsgServer) maxTokens(ctx context.Context) math.Int {
	return math.NewInt(types.MaxTotalVotingPower).Mul(s.keeper.PowerReduction(ctx))
}

func (s stakingLimitMsgServer) checkAdded(ctx context.Context, amount math.Int) error {
	limit := s.maxTokens(ctx)
	if amount.GT(limit) {
		return sdkerrors.ErrInvalidRequest.Wrapf("staking amount %s exceeds maximum total voting power token limit %s", amount, limit)
	}
	denom, err := s.keeper.BondDenom(ctx)
	if err != nil {
		return err
	}
	bonded := s.bank.GetBalance(ctx, s.keeper.GetBondedPool(ctx).GetAddress(), denom).Amount
	notBonded := s.bank.GetBalance(ctx, s.keeper.GetNotBondedPool(ctx).GetAddress(), denom).Amount
	staked := bonded.Add(notBonded)
	if staked.GT(limit) || amount.GT(limit.Sub(staked)) {
		return sdkerrors.ErrInvalidRequest.Wrapf("staking exceeds maximum total voting power: requested %s, available %s", amount, limit.Sub(staked))
	}
	return nil
}

func (s stakingLimitMsgServer) checkRemoved(ctx context.Context, validator string, amount math.Int) error {
	if amount.GT(s.maxTokens(ctx)) {
		return sdkerrors.ErrInvalidRequest.Wrap("staking amount exceeds maximum total voting power token limit")
	}
	addr, err := sdk.ValAddressFromBech32(validator)
	if err != nil {
		return err
	}
	val, err := s.keeper.GetValidator(ctx, addr)
	if err != nil {
		return err
	}
	if amount.GT(val.Tokens) {
		return sdkerrors.ErrInvalidRequest.Wrap("staking amount exceeds source validator tokens")
	}
	return nil
}

func (s stakingLimitMsgServer) CreateValidator(ctx context.Context, msg *stakingtypes.MsgCreateValidator) (*stakingtypes.MsgCreateValidatorResponse, error) {
	if err := s.checkAdded(ctx, msg.Value.Amount); err != nil {
		return nil, err
	}
	return s.MsgServer.CreateValidator(ctx, msg)
}

func (s stakingLimitMsgServer) Delegate(ctx context.Context, msg *stakingtypes.MsgDelegate) (*stakingtypes.MsgDelegateResponse, error) {
	if err := s.checkAdded(ctx, msg.Amount.Amount); err != nil {
		return nil, err
	}
	return s.MsgServer.Delegate(ctx, msg)
}

func (s stakingLimitMsgServer) Undelegate(ctx context.Context, msg *stakingtypes.MsgUndelegate) (*stakingtypes.MsgUndelegateResponse, error) {
	if err := s.checkRemoved(ctx, msg.ValidatorAddress, msg.Amount.Amount); err != nil {
		return nil, err
	}
	return s.MsgServer.Undelegate(ctx, msg)
}

func (s stakingLimitMsgServer) BeginRedelegate(ctx context.Context, msg *stakingtypes.MsgBeginRedelegate) (*stakingtypes.MsgBeginRedelegateResponse, error) {
	if err := s.checkRemoved(ctx, msg.ValidatorSrcAddress, msg.Amount.Amount); err != nil {
		return nil, err
	}
	return s.MsgServer.BeginRedelegate(ctx, msg)
}
