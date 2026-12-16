package app_test

import (
	"fmt"
	"math/big"
	"math/rand"
	"testing"
	"time"

	"cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	tmproto "github.com/cometbft/cometbft/proto/tendermint/types"
	tmtypes "github.com/cometbft/cometbft/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/ed25519"
	"github.com/cosmos/cosmos-sdk/testutil/sims"
	sdk "github.com/cosmos/cosmos-sdk/types"
	distrtypes "github.com/cosmos/cosmos-sdk/x/distribution/types"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
	"github.com/firmachain/firmachain/app/apptesting"
	"github.com/stretchr/testify/require"
)

func TestStakingFixtureFundsAccountsInWholeFCT(t *testing.T) {
	a, ctx, accounts := apptesting.SetupApp(t, "colosseum-1", bondDenom)
	want := sdk.DefaultPowerReduction.MulRaw(100_000_000)
	for _, account := range accounts {
		balance := a.AppKeepers.BankKeeper.GetBalance(ctx, account.Address, bondDenom)
		require.Equal(t, want.String(), balance.Amount.String())
	}
}

func TestStakingMixedMessagesAcrossBlocks(t *testing.T) {
	a, ctx, accounts := apptesting.SetupApp(t, "colosseum-1", bondDenom)
	for i := 0; i < 3; i++ {
		apptesting.MustFundAccount(a, ctx, accounts[i].Address, bondDenom, mustInt(t, "1000000000000000000000"))
	}
	height, blockTime := int64(1), ctx.BlockTime()
	block := func(msg sdk.Msg, signer int, wantCode uint32) *abci.ExecTxResult {
		t.Helper()
		var txs [][]byte
		if msg != nil {
			current := a.BaseApp.NewUncachedContext(false, tmproto.Header{ChainID: "colosseum-1", Height: height, Time: blockTime})
			acc := a.AppKeepers.AccountKeeper.GetAccount(current, accounts[signer].Address)
			tx, err := sims.GenSignedMockTx(rand.New(rand.NewSource(height)), a.GetTxConfig(), []sdk.Msg{msg}, nil, 2_000_000,
				"colosseum-1", []uint64{acc.GetAccountNumber()}, []uint64{acc.GetSequence()}, accounts[signer].PrivKey)
			require.NoError(t, err)
			bz, err := a.GetTxConfig().TxEncoder()(tx)
			require.NoError(t, err)
			txs = [][]byte{bz}
		}
		res, err := a.FinalizeBlock(&abci.RequestFinalizeBlock{Height: height, Time: blockTime, Txs: txs})
		require.NoError(t, err, "EndBlock height %d", height)
		_, err = a.Commit()
		require.NoError(t, err)
		height++
		blockTime = blockTime.Add(time.Second)
		if msg == nil {
			return nil
		}
		result := res.TxResults[0]
		t.Logf("height=%d msg=%T code=%d gas=%d log=%s", height-1, msg, result.Code, result.GasUsed, result.Log)
		require.Equal(t, wantCode, result.Code, result.Log)
		return result
	}
	block(nil, 0, 0)
	vals := make([]string, 2)
	for i := 0; i < 2; i++ {
		vals[i] = sdk.ValAddress(accounts[i].Address).String()
		msg, err := stakingtypes.NewMsgCreateValidator(vals[i], ed25519.GenPrivKeyFromSecret([]byte(fmt.Sprintf("mixed-%d", i))).PubKey(),
			coin(bondDenom, pow10(18)), stakingtypes.NewDescription("mixed", "", "", "", ""),
			stakingtypes.NewCommissionRates(math.LegacyZeroDec(), math.LegacyZeroDec(), math.LegacyZeroDec()), math.NewInt(1))
		require.NoError(t, err)
		block(msg, i, 0)
	}
	block(stakingtypes.NewMsgDelegate(accounts[2].Address.String(), vals[0], coin(bondDenom, "1000000000000000000000")), 2, 0)
	block(stakingtypes.NewMsgBeginRedelegate(accounts[2].Address.String(), vals[0], vals[1], coin(bondDenom, "100000000000000000000")), 2, 0)
	block(stakingtypes.NewMsgUndelegate(accounts[2].Address.String(), vals[1], coin(bondDenom, "10000000000000000000")), 2, 0)
	block(distrtypes.NewMsgWithdrawDelegatorReward(accounts[2].Address.String(), vals[0]), 2, 0)
	underflow := block(stakingtypes.NewMsgUndelegate(accounts[2].Address.String(), vals[0], coin(bondDenom, maxUint256())), 2, 18)
	require.Contains(t, underflow.Log, "maximum total voting power token limit")
	require.NotContains(t, underflow.Log, "panic")
	redelegateOverflow := block(stakingtypes.NewMsgBeginRedelegate(accounts[2].Address.String(), vals[0], vals[1], coin(bondDenom, maxUint256())), 2, 18)
	require.Contains(t, redelegateOverflow.Log, "maximum total voting power token limit")
	require.NotContains(t, redelegateOverflow.Log, "panic")
	block(stakingtypes.NewMsgUndelegate(accounts[0].Address.String(), vals[0], coin(bondDenom, pow10(18))), 0, 0)
	block(nil, 0, 0)
	post := a.BaseApp.NewUncachedContext(false, tmproto.Header{ChainID: "colosseum-1", Height: height - 1, Time: blockTime})
	jailed, err := a.AppKeepers.StakingKeeper.GetValidator(post, sdk.ValAddress(accounts[0].Address))
	require.NoError(t, err)
	require.True(t, jailed.Jailed, "operator unbonding below min_self_delegation must jail the validator")
	validators, err := a.AppKeepers.StakingKeeper.GetAllValidators(post)
	require.NoError(t, err)
	delegations, err := a.AppKeepers.StakingKeeper.GetAllDelegations(post)
	require.NoError(t, err)
	for _, val := range validators {
		shares := math.LegacyZeroDec()
		for _, del := range delegations {
			if del.ValidatorAddress == val.OperatorAddress {
				shares = shares.Add(del.Shares)
			}
		}
		require.Equal(t, val.DelegatorShares.String(), shares.String())
	}
}

func TestStakingAmountLadderThroughBlocks(t *testing.T) {
	limit := new(big.Int).Mul(big.NewInt(tmtypes.MaxTotalVotingPower), sdk.DefaultPowerReduction.BigInt())
	for _, amount := range []string{
		"1000000", "1000000000000", "1000000000000000000",
		"1000000000000000000000000", "1150000000000000000000000",
		"9200000000000000000000000", "10000000000000000000000000",
		"1000000000000000000000000000000", pow10(36),
		bigSub(limit.String(), pow10(27)), limit.String(),
		pow10(37), pow2(128), maxUint256(),
	} {
		t.Run(amount, func(t *testing.T) {
			a, ctx, accounts := apptesting.SetupApp(t, "colosseum-1", bondDenom)
			// The maximum request cannot be funded alongside the genesis supply.
			currentSupply := a.AppKeepers.BankKeeper.GetSupply(ctx, bondDenom).Amount
			if mustInt(t, amount).LTE(mustInt(t, limit.String()).Sub(currentSupply)) {
				apptesting.MustFundAccount(a, ctx, accounts[0].Address, bondDenom, mustInt(t, amount))
			}
			_, err := a.FinalizeBlock(&abci.RequestFinalizeBlock{Height: 1, Time: ctx.BlockTime()})
			require.NoError(t, err)
			_, err = a.Commit()
			require.NoError(t, err)
			before := a.AppKeepers.BankKeeper.GetSupply(ctx, bondDenom).Amount
			acc := a.AppKeepers.AccountKeeper.GetAccount(ctx, accounts[0].Address)
			msg, err := stakingtypes.NewMsgCreateValidator(
				sdk.ValAddress(accounts[0].Address).String(), ed25519.GenPrivKeyFromSecret([]byte("ladder-"+amount)).PubKey(),
				coin(bondDenom, amount), stakingtypes.NewDescription("ladder", "", "", "", ""),
				stakingtypes.NewCommissionRates(math.LegacyZeroDec(), math.LegacyZeroDec(), math.LegacyZeroDec()), math.NewInt(1),
			)
			require.NoError(t, err)
			tx, err := sims.GenSignedMockTx(rand.New(rand.NewSource(1)), a.GetTxConfig(), []sdk.Msg{msg}, nil, 2_000_000,
				"colosseum-1", []uint64{acc.GetAccountNumber()}, []uint64{acc.GetSequence()}, accounts[0].PrivKey)
			require.NoError(t, err)
			bz, err := a.GetTxConfig().TxEncoder()(tx)
			require.NoError(t, err)
			blockTime := ctx.BlockTime().Add(time.Second)
			res, err := a.FinalizeBlock(&abci.RequestFinalizeBlock{Height: 2, Time: blockTime, Txs: [][]byte{bz}})
			require.NoError(t, err, "EndBlock at %s", amount)
			result := res.TxResults[0]
			_, err = a.Commit()
			require.NoError(t, err)
			post := a.BaseApp.NewUncachedContext(false, tmproto.Header{ChainID: "colosseum-1", Height: 2, Time: blockTime})
			accepted := mustInt(t, amount).BigInt().Cmp(new(big.Int).Sub(limit, mustInt(t, pow10(18)).BigInt())) <= 0
			t.Logf("amount=%s accepted=%t code=%d gas=%d log=%s", amount, accepted, result.Code, result.GasUsed, result.Log)
			if accepted {
				require.Zero(t, result.Code, result.Log)
			} else {
				require.EqualValues(t, 18, result.Code, "limit must be a typed business error: %s", result.Log)
				require.Contains(t, result.Log, "maximum total voting power")
			}
			supply := a.AppKeepers.BankKeeper.GetSupply(post, bondDenom).Amount
			t.Logf("supply before=%s after=%s (mint module runs each block)", before, supply)
			allBalances := math.ZeroInt()
			a.AppKeepers.BankKeeper.IterateAllBalances(post, func(_ sdk.AccAddress, c sdk.Coin) bool {
				if c.Denom == bondDenom {
					allBalances = allBalances.Add(c.Amount)
				}
				return false
			})
			require.Equal(t, supply.String(), allBalances.String(), "bank supply must equal the sum of all account and module balances")
			validators, err := a.AppKeepers.StakingKeeper.GetAllValidators(post)
			require.NoError(t, err)
			delegations, err := a.AppKeepers.StakingKeeper.GetAllDelegations(post)
			require.NoError(t, err)
			sumTokens := math.ZeroInt()
			for _, val := range validators {
				sumTokens = sumTokens.Add(val.Tokens)
				shares := math.LegacyZeroDec()
				for _, del := range delegations {
					if del.ValidatorAddress == val.OperatorAddress {
						shares = shares.Add(del.Shares)
					}
				}
				require.Equal(t, val.DelegatorShares.String(), shares.String(), "shares for %s", val.OperatorAddress)
			}
			staking := a.AppKeepers.StakingKeeper
			bank := a.AppKeepers.BankKeeper
			pools := bank.GetBalance(post, staking.GetBondedPool(post).GetAddress(), bondDenom).Amount.Add(
				bank.GetBalance(post, staking.GetNotBondedPool(post).GetAddress(), bondDenom).Amount)
			require.Equal(t, sumTokens.String(), pools.String(), "bonded + notbonded pool = validator tokens")
		})
	}
}

// A block-level regression: each signed delegation is ordinary and succeeds,
// while their combined consensus power must still fit CometBFT's validator set.
func TestStakingTotalVotingPowerAtBlockBoundary(t *testing.T) {
	a, ctx, accounts := apptesting.SetupApp(t, "colosseum-1", bondDenom)
	const stake = "600000000000000000000000000000000000" // 6e35 ufct = 6e17 power
	// Funding both stakes would itself exceed the global supply cap. The
	// second signed request is intentionally unfunded; MsgServer must reject
	// its consensus-power request before SDK balance and power conversions.
	apptesting.MustFundAccount(a, ctx, accounts[0].Address, bondDenom, mustInt(t, stake))
	// Commit an empty block so the following transactions use committed genesis state.
	_, err := a.FinalizeBlock(&abci.RequestFinalizeBlock{Height: 1, Time: ctx.BlockTime()})
	require.NoError(t, err)
	_, err = a.Commit()
	require.NoError(t, err)
	blockTime := ctx.BlockTime().Add(time.Second)
	var txs [][]byte
	for i := 0; i < 2; i++ {
		account := a.AppKeepers.AccountKeeper.GetAccount(ctx, accounts[i].Address)
		require.NotNil(t, account)
		msg, err := stakingtypes.NewMsgCreateValidator(
			sdk.ValAddress(accounts[i].Address).String(),
			ed25519.GenPrivKeyFromSecret([]byte(fmt.Sprintf("load-val-%d", i))).PubKey(),
			coin(bondDenom, stake),
			stakingtypes.NewDescription(fmt.Sprintf("load-val-%d", i), "", "", "", ""),
			stakingtypes.NewCommissionRates(math.LegacyZeroDec(), math.LegacyZeroDec(), math.LegacyZeroDec()), math.NewInt(1),
		)
		require.NoError(t, err)
		tx, err := sims.GenSignedMockTx(rand.New(rand.NewSource(int64(i))), a.GetTxConfig(), []sdk.Msg{msg}, nil,
			2_000_000, "colosseum-1", []uint64{account.GetAccountNumber()}, []uint64{account.GetSequence()}, accounts[i].PrivKey)
		require.NoError(t, err)
		bz, err := a.GetTxConfig().TxEncoder()(tx)
		require.NoError(t, err)
		txs = append(txs, bz)
	}
	res, err := a.FinalizeBlock(&abci.RequestFinalizeBlock{Height: 2, Time: blockTime, Txs: txs})
	require.NoError(t, err, "EndBlock must complete")
	for i, tx := range res.TxResults {
		t.Logf("create validator %d: code=%d gas=%d log=%s", i, tx.Code, tx.GasUsed, tx.Log)
		if i == 0 {
			require.Zero(t, tx.Code, "first validator should fit: %s", tx.Log)
		} else {
			require.NotZero(t, tx.Code, "second validator would exceed CometBFT's maximum total voting power")
			require.Contains(t, tx.Log, "maximum total voting power")
		}
	}
	var totalPower int64 = 1 // genesis validator
	for _, update := range res.ValidatorUpdates {
		totalPower += update.Power
	}
	t.Logf("EndBlock validator updates=%v; combined power=%d, CometBFT maximum=%d", res.ValidatorUpdates, totalPower, tmtypes.MaxTotalVotingPower)
	require.LessOrEqual(t, totalPower, tmtypes.MaxTotalVotingPower,
		"a successful block must produce a validator set accepted by CometBFT")
}
