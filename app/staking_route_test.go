package app_test

import (
	"math/rand"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	tmproto "github.com/cometbft/cometbft/proto/tendermint/types"
	tmtypes "github.com/cometbft/cometbft/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/ed25519"
	"github.com/cosmos/cosmos-sdk/testutil/sims"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/x/authz"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
	"github.com/firmachain/firmachain/app/apptesting"
)

// This is an outer signed MsgExec. The older ante implementation explicitly
// unpacked it; the MsgServer implementation also checks the inner message.
func TestSignedAuthzStakingLimit(t *testing.T) {
	a, ctx, accounts := apptesting.SetupApp(t, "colosseum-1", bondDenom)
	height, blockTime := int64(1), ctx.BlockTime()
	block := func(msg sdk.Msg, signer int) *abci.ExecTxResult {
		t.Helper()
		var txs [][]byte
		if msg != nil {
			current := a.BaseApp.NewUncachedContext(false, tmproto.Header{ChainID: "colosseum-1", Height: height, Time: blockTime})
			account := a.AppKeepers.AccountKeeper.GetAccount(current, accounts[signer].Address)
			tx, err := sims.GenSignedMockTx(rand.New(rand.NewSource(height)), a.GetTxConfig(), []sdk.Msg{msg}, nil, 2_000_000,
				"colosseum-1", []uint64{account.GetAccountNumber()}, []uint64{account.GetSequence()}, accounts[signer].PrivKey)
			require.NoError(t, err)
			bz, err := a.GetTxConfig().TxEncoder()(tx)
			require.NoError(t, err)
			txs = [][]byte{bz}
		}
		res, err := a.FinalizeBlock(&abci.RequestFinalizeBlock{Height: height, Time: blockTime, Txs: txs})
		require.NoError(t, err)
		_, err = a.Commit()
		require.NoError(t, err)
		height++
		blockTime = blockTime.Add(time.Second)
		if msg == nil {
			return nil
		}
		return res.TxResults[0]
	}
	block(nil, 0)
	valAddr := sdk.ValAddress(accounts[1].Address)
	zero := math.LegacyZeroDec()
	create, err := stakingtypes.NewMsgCreateValidator(valAddr.String(), ed25519.GenPrivKeyFromSecret([]byte("signed-authz-limit")).PubKey(),
		sdk.NewCoin(bondDenom, sdk.DefaultPowerReduction), stakingtypes.NewDescription("signed-authz", "", "", "", ""),
		stakingtypes.NewCommissionRates(zero, zero, zero), math.NewInt(1))
	require.NoError(t, err)
	require.Zero(t, block(create, 1).Code)
	limit := math.NewInt(tmtypes.MaxTotalVotingPower).Mul(sdk.DefaultPowerReduction)
	over := limit.AddRaw(1)
	maxCoin := sdk.NewCoin(bondDenom, over)
	authorization, err := stakingtypes.NewStakeAuthorization([]sdk.ValAddress{valAddr}, nil,
		stakingtypes.AuthorizationType_AUTHORIZATION_TYPE_DELEGATE, &maxCoin)
	require.NoError(t, err)
	expiry := blockTime.Add(time.Hour)
	grant, err := authz.NewMsgGrant(accounts[0].Address, accounts[2].Address, authorization, &expiry)
	require.NoError(t, err)
	require.Zero(t, block(grant, 0).Code)
	delegate := stakingtypes.NewMsgDelegate(accounts[0].Address.String(), valAddr.String(), maxCoin)
	exec := authz.NewMsgExec(accounts[2].Address, []sdk.Msg{delegate})
	result := block(&exec, 2)
	require.EqualValues(t, 18, result.Code, result.Log)
	require.Contains(t, result.Log, "maximum total voting power")
}

// A wasm staking message reaches MsgServiceRouter from inside contract
// execution. There is no staking-emitting wasm fixture in app/apptesting, so
// direct router execution checks that shared inner dispatch path.
func TestStakingLimitOnInnerMessageRoutes(t *testing.T) {
	const overLimit = "1200000000000000000000000000000000000"
	for _, route := range []string{"inner-router", "authz-msg-exec"} {
		t.Run(route, func(t *testing.T) {
			e := newEnv(t)
			e.ctx = e.ctx.WithConsensusParams(tmproto.ConsensusParams{Validator: &tmproto.ValidatorParams{PubKeyTypes: []string{"ed25519"}}})
			delegator, operator, grantee := e.addr(0), e.addr(1), e.addr(2)
			validator := e.newValidator(operator, "inner-route-"+route)
			msg := stakingtypes.NewMsgDelegate(delegator.String(), validator, coin(bondDenom, overLimit))
			if route == "authz-msg-exec" {
				valAddr, err := sdk.ValAddressFromBech32(validator)
				require.NoError(t, err)
				limit := coin(bondDenom, overLimit)
				grant, err := stakingtypes.NewStakeAuthorization([]sdk.ValAddress{valAddr}, nil,
					stakingtypes.AuthorizationType_AUTHORIZATION_TYPE_DELEGATE, &limit)
				require.NoError(t, err)
				e.grant(delegator, grantee, grant)
				err = e.execAs(grantee, msg)
				require.ErrorContains(t, err, "maximum total voting power")
				return
			}
			require.ErrorContains(t, e.exec(msg), "maximum total voting power")
		})
	}
}
