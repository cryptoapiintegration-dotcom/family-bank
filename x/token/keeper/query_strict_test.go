package keeper_test

import (
	"math/big"
	"testing"

	"github.com/cosmos/cosmos-sdk/types/query"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/firmachain/firmachain/x/token/types"
)

func TestTokenDataAllPaginationAndExactMaxSupply(t *testing.T) {
	ctx, s, ms, owner := setup(t)
	tk := s.App.AppKeepers.TokenKeeper
	max := new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 256), big.NewInt(1)).String()
	for _, tc := range []struct{ symbol, supply string }{
		{"ALPHA", "1"}, {"BRAVO", "2"}, {"CHARLIE", max}, {"DELTA", "4"},
	} {
		_, err := ms.CreateToken(ctx, types.NewMsgCreateToken(owner, tc.symbol, tc.symbol, "uri", mustInt(t, tc.supply), 6, true, true))
		require.NoError(t, err, "symbol=%s supply=%s", tc.symbol, tc.supply)
	}
	read := func(page *query.PageRequest) *types.QueryAllTokenDataResponse {
		t.Helper()
		res, err := tk.TokenDataAll(ctx, &types.QueryAllTokenDataRequest{Pagination: page})
		require.NoError(t, err, "page=%+v", page)
		require.Len(t, res.TokenData, len(res.TotalSupplies), "page=%+v", page)
		for i := range res.TokenData {
			require.Equal(t, res.TokenData[i].TokenID, res.TotalSupplies[i].TokenID, "page=%+v item=%d", page, i)
		}
		return res
	}
	first := read(&query.PageRequest{Limit: 2, CountTotal: true})
	require.Equal(t, []string{"ualpha", "ubravo"}, []string{first.TokenData[0].TokenID, first.TokenData[1].TokenID})
	require.Equal(t, uint64(4), first.Pagination.Total)
	require.NotEmpty(t, first.Pagination.NextKey)
	next := read(&query.PageRequest{Limit: 2, Key: first.Pagination.NextKey})
	require.Equal(t, []string{"ucharlie", "udelta"}, []string{next.TokenData[0].TokenID, next.TokenData[1].TokenID})
	require.Empty(t, next.Pagination.NextKey)
	require.Equal(t, max, next.TotalSupplies[0].TotalSupply.String())
	require.Len(t, max, 78) // 2^256-1 is 78 decimal digits.
	offset := read(&query.PageRequest{Limit: 2, Offset: 1})
	require.Equal(t, []string{"ubravo", "ucharlie"}, []string{offset.TokenData[0].TokenID, offset.TokenData[1].TokenID})
	reverse := read(&query.PageRequest{Limit: 2, Reverse: true})
	require.Equal(t, []string{"udelta", "ucharlie"}, []string{reverse.TokenData[0].TokenID, reverse.TokenData[1].TokenID})
	single, err := tk.TokenData(ctx, &types.QueryGetTokenDataRequest{TokenID: "ucharlie"})
	require.NoError(t, err)
	require.Equal(t, max, single.TotalSupply.String())
	_, err = tk.TokenData(ctx, &types.QueryGetTokenDataRequest{TokenID: "missing"})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
}
