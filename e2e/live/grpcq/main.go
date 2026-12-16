// Command grpcq is a tiny gRPC client used by e2e/live/run.sh when grpcurl is
// not installed. It queries a live node over real gRPC and prints exact values.
//
//	grpcq <host:port> supply <denom>
//	grpcq <host:port> balance <address> <denom>
//	grpcq <host:port> token-decimal <token-id>
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"

	"github.com/cosmos/cosmos-sdk/codec"
	codectypes "github.com/cosmos/cosmos-sdk/codec/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

func main() {
	if len(os.Args) < 4 {
		fmt.Fprintln(os.Stderr, "usage: grpcq <host:port> supply|balance|token-supply args...")
		os.Exit(2)
	}

	// the SDK codec handles gogoproto custom types (math.Int) like real clients do
	cdc := codec.NewProtoCodec(codectypes.NewInterfaceRegistry())
	conn, err := grpc.NewClient(os.Args[1],
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithDefaultCallOptions(grpc.ForceCodec(cdc.GRPCCodec())))
	if err != nil {
		fail(err)
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	switch os.Args[2] {
	case "supply":
		res, err := banktypes.NewQueryClient(conn).SupplyOf(ctx, &banktypes.QuerySupplyOfRequest{Denom: os.Args[3]})
		if err != nil {
			fail(err)
		}
		fmt.Println(res.Amount.Amount.String())
	case "balance":
		if len(os.Args) < 5 {
			fail(fmt.Errorf("balance needs address and denom"))
		}
		res, err := banktypes.NewQueryClient(conn).Balance(ctx, &banktypes.QueryBalanceRequest{Address: os.Args[3], Denom: os.Args[4]})
		if err != nil {
			fail(err)
		}
		fmt.Println(res.Balance.Amount.String())
	case "token-decimal":
		res, err := tokentypes.NewQueryClient(conn).TokenData(ctx, &tokentypes.QueryGetTokenDataRequest{TokenID: os.Args[3]})
		if err != nil {
			fail(err)
		}
		fmt.Println(res.TokenData.Decimal)
	default:
		fail(fmt.Errorf("unknown command %q", os.Args[2]))
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "error:", err)
	os.Exit(1)
}
