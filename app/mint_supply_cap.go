package app

import (
	"context"

	"cosmossdk.io/math"
	"github.com/cometbft/cometbft/types"
	bankkeeper "github.com/cosmos/cosmos-sdk/x/bank/keeper"
	minttypes "github.com/cosmos/cosmos-sdk/x/mint/types"
	stakingkeeper "github.com/cosmos/cosmos-sdk/x/staking/keeper"

	appparams "github.com/firmachain/firmachain/app/params"
)

// The SDK recalculates annual provisions before minting each block. Returning
// zero when the next provision would cross the cap preserves block production
// and leaves any remainder below one normal block of inflation unissued.
func cappedInflation(bank bankkeeper.Keeper, staking *stakingkeeper.Keeper) minttypes.InflationCalculationFn {
	return func(ctx context.Context, minter minttypes.Minter, params minttypes.Params, bondedRatio math.LegacyDec) math.LegacyDec {
		inflation := minttypes.DefaultInflationCalculationFn(ctx, minter, params, bondedRatio)
		if params.MintDenom != appparams.BaseCoinUnit {
			return inflation
		}
		limit := math.NewInt(types.MaxTotalVotingPower).Mul(staking.PowerReduction(ctx))
		current := bank.GetSupply(ctx, appparams.BaseCoinUnit).Amount
		if current.GTE(limit) || params.BlocksPerYear == 0 {
			return math.LegacyZeroDec()
		}
		stakingSupply, err := staking.StakingTokenSupply(ctx)
		if err != nil {
			// x/mint will report the same keeper error before calling this function.
			return math.LegacyZeroDec()
		}
		provision := inflation.MulInt(stakingSupply).QuoInt(math.NewInt(int64(params.BlocksPerYear))).TruncateInt()
		if provision.GT(limit.Sub(current)) {
			return math.LegacyZeroDec()
		}
		return inflation
	}
}
