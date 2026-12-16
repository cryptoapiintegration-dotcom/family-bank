package app_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/firmachain/firmachain/app"
	"github.com/firmachain/firmachain/app/apptesting"
	appparams "github.com/firmachain/firmachain/app/params"
	"github.com/spf13/cobra"
)

func TestDefaultGenesisHasUfctMetadata(t *testing.T) {
	a, _, _ := apptesting.SetupApp(t, "colosseum-1", appparams.DefaultBondDenom)
	gs := a.NewDefaultGenesisState(a.AppCodec())

	var bank banktypes.GenesisState
	a.AppCodec().MustUnmarshalJSON(gs[banktypes.ModuleName], &bank)
	require.Len(t, bank.DenomMetadata, 1)
	md := bank.DenomMetadata[0]
	require.NoError(t, md.Validate())
	require.Equal(t, "ufct", md.Base)
	require.Equal(t, "fct", md.Display)
	require.Equal(t, uint32(appparams.HumanCoinExponent), md.DenomUnits[1].Exponent)
	require.Equal(t, app.UfctDenomMetadata().Name, md.Name)
}

// The bank basic module override must keep the real codecs, otherwise the
// `tx bank send` command panics on a nil address codec.
func TestBankTxCmdHasAddressCodec(t *testing.T) {
	a, _, _ := apptesting.SetupApp(t, "colosseum-1", appparams.DefaultBondDenom)
	bank, ok := a.ModuleBasicManager()[banktypes.ModuleName].(interface{ GetTxCmd() *cobra.Command })
	require.True(t, ok)

	send, _, err := bank.GetTxCmd().Find([]string{"send"})
	require.NoError(t, err)

	from := sdk.AccAddress([]byte("from_address________")).String()
	require.NoError(t, send.Flags().Set(flags.FlagGenerateOnly, "true"))
	send.SetContext(context.WithValue(context.Background(), client.ClientContextKey, &client.Context{}))
	require.NotPanics(t, func() {
		err = send.RunE(send, []string{from, "not-an-address", "1ufct"})
	})
	require.ErrorContains(t, err, "decoding bech32 failed")
}
