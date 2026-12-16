package cli_test

import (
	"bytes"
	"context"
	"math/big"
	"testing"

	"github.com/cosmos/cosmos-sdk/client"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/firmachain/firmachain/app"
	"github.com/firmachain/firmachain/x/token/client/cli"
	tokentypes "github.com/firmachain/firmachain/x/token/types"
	"github.com/spf13/cobra"
	"github.com/stretchr/testify/require"
)

func TestTokenTxCommandsRejectNonCanonicalAndOverflowAmounts(t *testing.T) {
	overflow := new(big.Int).Lsh(big.NewInt(1), 256).String()
	commands := []struct {
		name        string
		makeCommand func() *cobra.Command
		args        func(string) []string
		errorPrefix string
	}{
		{"create", cli.CmdCreateToken, func(amount string) []string { return []string{"Game", "GAME", "uri", amount, "6", "true", "true"} }, "invalid total-supply"},
		{"mint", cli.CmdMint, func(amount string) []string { return []string{"ugame", amount, "firma1destination"} }, "invalid amount"},
		{"burn", cli.CmdBurn, func(amount string) []string { return []string{"ugame", amount} }, "invalid amount"},
	}
	for _, tc := range commands {
		for _, amount := range []string{"010", overflow} {
			t.Run(tc.name+"/"+amount, func(t *testing.T) {
				cmd := tc.makeCommand()
				cmd.SilenceUsage = true
				cmd.SilenceErrors = true
				cmd.SetContext(context.Background())
				enc := app.MakeEncodingConfig()
				output := &bytes.Buffer{}
				tokentypes.RegisterInterfaces(enc.InterfaceRegistry)
				require.NoError(t, client.SetCmdClientContext(cmd, client.Context{}.WithFrom("owner").WithFromAddress(sdk.AccAddress([]byte("owner_______________"))).WithChainID("colosseum-1").WithGenerateOnly(true).WithTxConfig(enc.TxConfig).WithCodec(enc.Marshaler).WithInterfaceRegistry(enc.InterfaceRegistry).WithOutput(output)))
				require.NoError(t, cmd.Flags().Set("generate-only", "true"))
				require.NoError(t, cmd.Flags().Set("account-number", "1"))
				require.NoError(t, cmd.Flags().Set("sequence", "1"))
				cmd.SetArgs(tc.args(amount))
				err := cmd.Execute()
				require.ErrorContains(t, err, tc.errorPrefix, "command=%s amount=%q", tc.name, amount)
				if amount == overflow {
					require.ErrorContains(t, err, "between 0 and 2^256-1")
				} else {
					require.ErrorContains(t, err, "leading zeroes")
				}
			})
		}
	}
}

func TestTokenTxCommandsGenerateExactMessages(t *testing.T) {
	owner := sdk.AccAddress([]byte("owner_______________")).String()
	receiver := sdk.AccAddress([]byte("receiver____________")).String()
	for _, tc := range []struct {
		name    string
		command func() *cobra.Command
		args    []string
		check   func(*testing.T, sdk.Msg)
	}{
		{"create", cli.CmdCreateToken, []string{"Game", "GAME", "ipfs://game", "18446744073709551616", "6", "true", "false"}, func(t *testing.T, msg sdk.Msg) {
			got, ok := msg.(*tokentypes.MsgCreateToken)
			require.True(t, ok, "message type %T", msg)
			require.Equal(t, owner, got.Owner)
			require.Equal(t, "Game", got.Name)
			require.Equal(t, "GAME", got.Symbol)
			require.Equal(t, "ipfs://game", got.TokenURI)
			require.Equal(t, "18446744073709551616", got.TotalSupply.String())
			require.Equal(t, uint64(6), got.Decimal)
			require.True(t, got.Mintable)
			require.False(t, got.Burnable)
		}},
		{"mint", cli.CmdMint, []string{"uother", "12345678901234567890", receiver}, func(t *testing.T, msg sdk.Msg) {
			got, ok := msg.(*tokentypes.MsgMint)
			require.True(t, ok, "message type %T", msg)
			require.Equal(t, owner, got.Owner)
			require.Equal(t, "uother", got.TokenID)
			require.Equal(t, "12345678901234567890", got.Amount.String())
			require.Equal(t, receiver, got.ToAddress)
		}},
		{"burn", cli.CmdBurn, []string{"uother", "987654321"}, func(t *testing.T, msg sdk.Msg) {
			got, ok := msg.(*tokentypes.MsgBurn)
			require.True(t, ok, "message type %T", msg)
			require.Equal(t, owner, got.Owner)
			require.Equal(t, "uother", got.TokenID)
			require.Equal(t, "987654321", got.Amount.String())
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cmd := tc.command()
			cmd.SilenceUsage = true
			cmd.SilenceErrors = true
			cmd.SetContext(context.Background())
			enc := app.MakeEncodingConfig()
			output := &bytes.Buffer{}
			tokentypes.RegisterInterfaces(enc.InterfaceRegistry)
			require.NoError(t, client.SetCmdClientContext(cmd, client.Context{}.WithFrom("owner").WithFromAddress(sdk.AccAddress([]byte("owner_______________"))).WithChainID("colosseum-1").WithGenerateOnly(true).WithTxConfig(enc.TxConfig).WithCodec(enc.Marshaler).WithInterfaceRegistry(enc.InterfaceRegistry).WithOutput(output)))
			require.NoError(t, cmd.Flags().Set("generate-only", "true"))
			require.NoError(t, cmd.Flags().Set("account-number", "1"))
			require.NoError(t, cmd.Flags().Set("sequence", "1"))
			cmd.SetArgs(tc.args)
			require.NoError(t, cmd.Execute())
			tx, err := enc.TxConfig.TxJSONDecoder()(output.Bytes())
			require.NoError(t, err, "output=%s", output.String())
			require.Len(t, tx.GetMsgs(), 1)
			tc.check(t, tx.GetMsgs()[0])
		})
	}
}
