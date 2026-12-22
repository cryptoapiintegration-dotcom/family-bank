package familyapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	appparams "github.com/firmachain/firmachain/app/params"
	_ "modernc.org/sqlite"
)

var (
	ErrNotFound        = errors.New("not found")
	ErrVersionConflict = errors.New("annotation version conflict")
	ErrAlreadyExists   = errors.New("already exists")
)

type Store struct {
	db *sql.DB
}

type User struct {
	ID                string `json:"id"`
	Login             string `json:"login"`
	DisplayName       string `json:"display_name"`
	Relation          string `json:"relation"`
	Role              string `json:"role"`
	GoogleSub         string `json:"google_sub,omitempty"`
	PasswordHash      string `json:"-"`
	PinHash           string `json:"-"`
	PinFailedAttempts int    `json:"-"`
	PinLockedUntilUTC int64  `json:"pin_locked_until_utc,omitempty"`
	WalletAddr        string `json:"wallet_addr"`
	WalletAddrHex     string `json:"wallet_addr_hex"`
	WalletEncKey      []byte `json:"-"`
	WalletEncNonce    []byte `json:"-"`
	AvatarKey         string `json:"avatar_key"`
	AccentColor       string `json:"accent_color"`
	DailyLimitUrub    int64  `json:"daily_limit_urub"`
	HasPassword       bool   `json:"has_password"`
	HasPin            bool   `json:"has_pin"`
	HasGoogle         bool   `json:"has_google"`
	CreatedAtUTC      int64  `json:"created_at_utc"`
	UpdatedAtUTC      int64  `json:"updated_at_utc"`
}

type Invite struct {
	Code         string `json:"code"`
	Role         string `json:"role"`
	CreatedBy    string `json:"created_by"`
	ExpiresAtUTC int64  `json:"expires_at_utc"`
	UsedBy       string `json:"used_by,omitempty"`
	UsedAtUTC    int64  `json:"used_at_utc,omitempty"`
	CreatedAtUTC int64  `json:"created_at_utc"`
}

type Category struct {
	CategoryID string `json:"category_id"`
	Title      string `json:"title"`
	Kind       string `json:"kind"`
	Icon       string `json:"icon"`
	Color      string `json:"color"`
	IsArchived int    `json:"is_archived"`
}

type TxLedgerEntry struct {
	TxHash        string `json:"tx_hash"`
	MsgIndex      int    `json:"msg_index"`
	EventIndex    int    `json:"event_index"`
	Height        int64  `json:"height"`
	BlockHash     string `json:"block_hash"`
	BlockTimeUTC  int64  `json:"block_time_utc"`
	OpKind        string `json:"op_kind"`
	SenderAddr       string `json:"sender_addr"`
	SenderAddrHex    string `json:"sender_addr_hex"`
	RecipientAddr    string `json:"recipient_addr"`
	RecipientAddrHex string `json:"recipient_addr_hex"`
	SenderName       string `json:"sender_name,omitempty"`
	RecipientName    string `json:"recipient_name,omitempty"`
	Denom            string `json:"denom"`
	AmountRaw        string `json:"amount_raw"`
	OnchainMemo      string `json:"onchain_memo"`
	CategoryID       string `json:"category_id"`
	Comment          string `json:"comment"`
	TagsJSON         string `json:"tags_json"`
	UpdatedBy        string `json:"updated_by_addr"`
	UpdatedByHex     string `json:"updated_by_addr_hex,omitempty"`
	UpdatedAtUTC  int64  `json:"updated_at_utc"`
	Version       int64  `json:"version"`
}

type TxAnnotation struct {
	TxHash        string `json:"tx_hash"`
	MsgIndex      int    `json:"msg_index"`
	EventIndex    int    `json:"event_index"`
	CategoryID    string `json:"category_id"`
	Comment       string `json:"comment"`
	TagsJSON      string `json:"tags_json"`
	UpdatedByAddr    string `json:"updated_by_addr"`
	UpdatedByAddrHex string `json:"updated_by_addr_hex,omitempty"`
	UpdatedAtUTC  int64  `json:"updated_at_utc"`
	Version       int64  `json:"version"`
}

type SyncCursor struct {
	LastIndexedHeight int64  `json:"last_indexed_height"`
	LastBlockHash     string `json:"last_block_hash"`
	UpdatedAtUTC      int64  `json:"updated_at_utc"`
}

type ReportCategoryRow struct {
	CategoryID string `json:"category_id"`
	Title      string `json:"title"`
	Color      string `json:"color"`
	TotalUrub  int64  `json:"total_urub"`
	TxCount    int    `json:"tx_count"`
	ShareBps   int    `json:"share_bps"`
}

type ReportMemberRow struct {
	UserID      string `json:"user_id"`
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
	WalletAddr    string `json:"wallet_addr"`
	WalletAddrHex string `json:"wallet_addr_hex"`
	AccentColor   string `json:"accent_color"`
	TotalUrub   int64  `json:"total_urub"`
	TxCount     int    `json:"tx_count"`
}

type SpendingReport struct {
	Period           string              `json:"period"`
	Slice            string              `json:"slice"`
	Timezone         string              `json:"timezone"`
	FromUTC          int64               `json:"from_utc"`
	ToUTC            int64               `json:"to_utc"`
	TotalUrub        int64               `json:"total_urub"`
	PrevTotalUrub    int64               `json:"prev_total_urub"`
	ExcludedInternal int64               `json:"excluded_internal_urub"`
	Categories       []ReportCategoryRow `json:"categories"`
	Members          []ReportMemberRow   `json:"members"`
}

func OpenStore(dbPath string) (*Store, error) {
	if dbPath != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(dbPath), 0o700); err != nil {
			return nil, fmt.Errorf("create db dir: %w", err)
		}
	}
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)

	pragmas := []string{
		"PRAGMA journal_mode = WAL;",
		"PRAGMA synchronous = NORMAL;",
		"PRAGMA foreign_keys = ON;",
		"PRAGMA busy_timeout = 5000;",
		"PRAGMA cache_size = -16000;",
	}
	for _, p := range pragmas {
		if _, err := db.Exec(p); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("exec %s: %w", p, err)
		}
	}

	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *Store) migrate() error {
	schema := `
CREATE TABLE IF NOT EXISTS app_settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
	id TEXT PRIMARY KEY,
	login TEXT UNIQUE,
	display_name TEXT NOT NULL,
	relation TEXT NOT NULL DEFAULT '',
	role TEXT NOT NULL CHECK (role IN ('admin', 'parent', 'child')),
	google_sub TEXT UNIQUE,
	password_hash TEXT NOT NULL DEFAULT '',
	pin_hash TEXT NOT NULL DEFAULT '',
	pin_failed_attempts INTEGER NOT NULL DEFAULT 0,
	pin_locked_until_utc INTEGER NOT NULL DEFAULT 0,
	wallet_addr TEXT NOT NULL UNIQUE,
	wallet_enc_key BLOB NOT NULL,
	wallet_enc_nonce BLOB NOT NULL,
	avatar_key TEXT NOT NULL DEFAULT '',
	accent_color TEXT NOT NULL DEFAULT '#2563eb',
	daily_limit_urub INTEGER NOT NULL DEFAULT 0,
	created_at_utc INTEGER NOT NULL,
	updated_at_utc INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at_utc INTEGER NOT NULL,
	created_at_utc INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_states (
	state TEXT PRIMARY KEY,
	purpose TEXT NOT NULL,
	invite_code TEXT NOT NULL DEFAULT '',
	expires_at_utc INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS invites (
	code TEXT PRIMARY KEY,
	role TEXT NOT NULL CHECK (role IN ('parent', 'child')),
	created_by TEXT NOT NULL,
	expires_at_utc INTEGER NOT NULL,
	used_by TEXT NOT NULL DEFAULT '',
	used_at_utc INTEGER NOT NULL DEFAULT 0,
	created_at_utc INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS family_members_meta (
	address TEXT PRIMARY KEY,
	display_name TEXT NOT NULL,
	role_cache TEXT NOT NULL,
	avatar_key TEXT NOT NULL DEFAULT '',
	accent_color TEXT NOT NULL DEFAULT '#2563eb',
	created_at_utc INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
	category_id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'internal', 'savings', 'bonus')),
	icon TEXT NOT NULL DEFAULT '',
	color TEXT NOT NULL DEFAULT '#64748b',
	is_archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tx_ledger (
	tx_hash TEXT NOT NULL,
	msg_index INTEGER NOT NULL,
	event_index INTEGER NOT NULL,
	height INTEGER NOT NULL,
	block_hash TEXT NOT NULL,
	block_time_utc INTEGER NOT NULL,
	op_kind TEXT NOT NULL,
	sender_addr TEXT NOT NULL,
	recipient_addr TEXT NOT NULL,
	denom TEXT NOT NULL,
	amount_raw TEXT NOT NULL,
	onchain_memo TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (tx_hash, msg_index, event_index)
);
CREATE INDEX IF NOT EXISTS idx_tx_ledger_time_sender ON tx_ledger(block_time_utc, sender_addr);
CREATE INDEX IF NOT EXISTS idx_tx_ledger_height ON tx_ledger(height);

CREATE TABLE IF NOT EXISTS tx_annotations (
	tx_hash TEXT NOT NULL,
	msg_index INTEGER NOT NULL,
	event_index INTEGER NOT NULL DEFAULT 0,
	category_id TEXT REFERENCES categories(category_id),
	comment TEXT NOT NULL DEFAULT '',
	tags_json TEXT NOT NULL DEFAULT '[]',
	updated_by_addr TEXT NOT NULL DEFAULT '',
	updated_at_utc INTEGER NOT NULL,
	version INTEGER NOT NULL DEFAULT 1,
	PRIMARY KEY (tx_hash, msg_index, event_index)
);

CREATE TABLE IF NOT EXISTS tx_annotation_audit (
	audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
	tx_hash TEXT NOT NULL,
	msg_index INTEGER NOT NULL,
	event_index INTEGER NOT NULL DEFAULT 0,
	prev_category_id TEXT,
	new_category_id TEXT,
	prev_comment TEXT NOT NULL DEFAULT '',
	new_comment TEXT NOT NULL DEFAULT '',
	editor_addr TEXT NOT NULL DEFAULT '',
	edited_at_utc INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS orphaned_annotations (
	tx_hash TEXT NOT NULL,
	msg_index INTEGER NOT NULL,
	event_index INTEGER NOT NULL DEFAULT 0,
	category_id TEXT,
	comment TEXT NOT NULL DEFAULT '',
	tags_json TEXT NOT NULL DEFAULT '[]',
	updated_by_addr TEXT NOT NULL DEFAULT '',
	updated_at_utc INTEGER NOT NULL,
	version INTEGER NOT NULL,
	orphaned_at_utc INTEGER NOT NULL,
	PRIMARY KEY (tx_hash, msg_index, event_index)
);

CREATE TABLE IF NOT EXISTS sync_cursor (
	singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
	last_indexed_height INTEGER NOT NULL DEFAULT 0,
	last_block_hash TEXT NOT NULL DEFAULT '',
	updated_at_utc INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO sync_cursor (singleton_id, last_indexed_height, last_block_hash, updated_at_utc)
VALUES (1, 0, '', 0);
`
	if _, err := s.db.Exec(schema); err != nil {
		return fmt.Errorf("apply schema: %w", err)
	}
	if err := s.migrateAnnotationEventIndex(); err != nil {
		return fmt.Errorf("migrate annotation event_index: %w", err)
	}

	defaultCats := []Category{
		{CategoryID: "food", Title: "Продукты", Kind: "expense", Icon: "cart", Color: "#059669"},
		{CategoryID: "home", Title: "Дом и ЖКХ", Kind: "expense", Icon: "home", Color: "#2563eb"},
		{CategoryID: "transport", Title: "Транспорт", Kind: "expense", Icon: "car", Color: "#0284c7"},
		{CategoryID: "school", Title: "Школа и кружки", Kind: "expense", Icon: "book", Color: "#7c3aed"},
		{CategoryID: "health", Title: "Здоровье", Kind: "expense", Icon: "heart", Color: "#e11d48"},
		{CategoryID: "leisure", Title: "Досуг и игры", Kind: "expense", Icon: "star", Color: "#d97706"},
		{CategoryID: "other", Title: "Прочее", Kind: "expense", Icon: "tag", Color: "#64748b"},
		{CategoryID: "internal", Title: "Перевод в семье", Kind: "internal", Icon: "arrows", Color: "#475569"},
		{CategoryID: "savings", Title: "Копилка", Kind: "savings", Icon: "piggy", Color: "#10b981"},
		{CategoryID: "bonus", Title: "Бонусы", Kind: "bonus", Icon: "spark", Color: "#f59e0b"},
		{CategoryID: "emission", Title: "Эмиссия казны", Kind: "income", Icon: "bank", Color: "#b45309"},
	}
	for _, c := range defaultCats {
		_, err := s.db.Exec(
			`INSERT OR IGNORE INTO categories (category_id, title, kind, icon, color, is_archived) VALUES (?, ?, ?, ?, ?, 0)`,
			c.CategoryID, c.Title, c.Kind, c.Icon, c.Color,
		)
		if err != nil {
			return fmt.Errorf("seed category %s: %w", c.CategoryID, err)
		}
	}
	return nil
}

func (s *Store) tableHasColumn(table, column string) (bool, error) {
	rows, err := s.db.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			return false, err
		}
		if name == column {
			return true, nil
		}
	}
	return false, rows.Err()
}

func (s *Store) migrateAnnotationEventIndex() error {
	hasAnn, err := s.tableHasColumn("tx_annotations", "event_index")
	if err != nil {
		return err
	}
	if !hasAnn {
		stmts := []string{
			`CREATE TABLE tx_annotations_v2 (
				tx_hash TEXT NOT NULL,
				msg_index INTEGER NOT NULL,
				event_index INTEGER NOT NULL DEFAULT 0,
				category_id TEXT REFERENCES categories(category_id),
				comment TEXT NOT NULL DEFAULT '',
				tags_json TEXT NOT NULL DEFAULT '[]',
				updated_by_addr TEXT NOT NULL DEFAULT '',
				updated_at_utc INTEGER NOT NULL,
				version INTEGER NOT NULL DEFAULT 1,
				PRIMARY KEY (tx_hash, msg_index, event_index)
			)`,
			`INSERT INTO tx_annotations_v2 (tx_hash, msg_index, event_index, category_id, comment, tags_json, updated_by_addr, updated_at_utc, version)
			 SELECT tx_hash, msg_index, 0, category_id, comment, tags_json, updated_by_addr, updated_at_utc, version FROM tx_annotations`,
			`DROP TABLE tx_annotations`,
			`ALTER TABLE tx_annotations_v2 RENAME TO tx_annotations`,
		}
		for _, st := range stmts {
			if _, err := s.db.Exec(st); err != nil {
				return err
			}
		}
	}
	hasAudit, err := s.tableHasColumn("tx_annotation_audit", "event_index")
	if err != nil {
		return err
	}
	if !hasAudit {
		if _, err := s.db.Exec(`ALTER TABLE tx_annotation_audit ADD COLUMN event_index INTEGER NOT NULL DEFAULT 0`); err != nil {
			return err
		}
	}
	hasOrph, err := s.tableHasColumn("orphaned_annotations", "event_index")
	if err != nil {
		return err
	}
	if !hasOrph {
		stmts := []string{
			`CREATE TABLE orphaned_annotations_v2 (
				tx_hash TEXT NOT NULL,
				msg_index INTEGER NOT NULL,
				event_index INTEGER NOT NULL DEFAULT 0,
				category_id TEXT,
				comment TEXT NOT NULL DEFAULT '',
				tags_json TEXT NOT NULL DEFAULT '[]',
				updated_by_addr TEXT NOT NULL DEFAULT '',
				updated_at_utc INTEGER NOT NULL,
				version INTEGER NOT NULL,
				orphaned_at_utc INTEGER NOT NULL,
				PRIMARY KEY (tx_hash, msg_index, event_index)
			)`,
			`INSERT INTO orphaned_annotations_v2 (tx_hash, msg_index, event_index, category_id, comment, tags_json, updated_by_addr, updated_at_utc, version, orphaned_at_utc)
			 SELECT tx_hash, msg_index, 0, category_id, comment, tags_json, updated_by_addr, updated_at_utc, version, orphaned_at_utc FROM orphaned_annotations`,
			`DROP TABLE orphaned_annotations`,
			`ALTER TABLE orphaned_annotations_v2 RENAME TO orphaned_annotations`,
		}
		for _, st := range stmts {
			if _, err := s.db.Exec(st); err != nil {
				return err
			}
		}
	}
	return nil
}

const SettingShowCBAccountsToParents = "show_cb_accounts_to_parents"

func (s *Store) GetSetting(ctx context.Context, key string) (string, error) {
	var val string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM app_settings WHERE key = ?`, key).Scan(&val)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return val, err
}

func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		key, value,
	)
	return err
}

func (s *Store) GetShowCBAccountsToParents(ctx context.Context) (bool, error) {
	val, err := s.GetSetting(ctx, SettingShowCBAccountsToParents)
	if err != nil {
		return false, err
	}
	return strings.EqualFold(strings.TrimSpace(val), "true"), nil
}

func (s *Store) SetShowCBAccountsToParents(ctx context.Context, show bool) error {
	v := "false"
	if show {
		v = "true"
	}
	return s.SetSetting(ctx, SettingShowCBAccountsToParents, v)
}

func (s *Store) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&n)
	return n, err
}

func (s *Store) CreateUser(ctx context.Context, u *User) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var loginVal any
	if strings.TrimSpace(u.Login) != "" {
		loginVal = strings.ToLower(strings.TrimSpace(u.Login))
	}
	var googleVal any
	if strings.TrimSpace(u.GoogleSub) != "" {
		googleVal = strings.TrimSpace(u.GoogleSub)
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO users (
			id, login, display_name, relation, role, google_sub,
			password_hash, pin_hash, pin_failed_attempts, pin_locked_until_utc,
			wallet_addr, wallet_enc_key, wallet_enc_nonce, avatar_key, accent_color,
			daily_limit_urub, created_at_utc, updated_at_utc
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		u.ID, loginVal, u.DisplayName, u.Relation, u.Role, googleVal,
		u.PasswordHash, u.PinHash, u.PinFailedAttempts, u.PinLockedUntilUTC,
		u.WalletAddr, u.WalletEncKey, u.WalletEncNonce, u.AvatarKey, u.AccentColor,
		u.DailyLimitUrub, u.CreatedAtUTC, u.UpdatedAtUTC,
	)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return ErrAlreadyExists
		}
		return err
	}

	_, err = tx.ExecContext(ctx, `
		INSERT OR REPLACE INTO family_members_meta (
			address, display_name, role_cache, avatar_key, accent_color, created_at_utc
		) VALUES (?, ?, ?, ?, ?, ?)`,
		u.WalletAddr, u.DisplayName, u.Role, u.AvatarKey, u.AccentColor, u.CreatedAtUTC,
	)
	if err != nil {
		return err
	}
	u.WalletAddrHex = appparams.TryBech32ToEIP55(u.WalletAddr)
	return tx.Commit()
}

func scanUser(row interface{ Scan(dest ...any) error }) (*User, error) {
	var u User
	var login, googleSub sql.NullString
	err := row.Scan(
		&u.ID, &login, &u.DisplayName, &u.Relation, &u.Role, &googleSub,
		&u.PasswordHash, &u.PinHash, &u.PinFailedAttempts, &u.PinLockedUntilUTC,
		&u.WalletAddr, &u.WalletEncKey, &u.WalletEncNonce, &u.AvatarKey, &u.AccentColor,
		&u.DailyLimitUrub, &u.CreatedAtUTC, &u.UpdatedAtUTC,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	u.WalletAddrHex = appparams.TryBech32ToEIP55(u.WalletAddr)
	u.Login = login.String
	u.GoogleSub = googleSub.String
	u.HasPassword = u.PasswordHash != ""
	u.HasPin = u.PinHash != ""
	u.HasGoogle = u.GoogleSub != ""
	return &u, nil
}

const userSelectCols = `
	id, login, display_name, relation, role, google_sub,
	password_hash, pin_hash, pin_failed_attempts, pin_locked_until_utc,
	wallet_addr, wallet_enc_key, wallet_enc_nonce, avatar_key, accent_color,
	daily_limit_urub, created_at_utc, updated_at_utc
`

func (s *Store) GetUserByID(ctx context.Context, id string) (*User, error) {
	return scanUser(s.db.QueryRowContext(ctx, `SELECT `+userSelectCols+` FROM users WHERE id = ?`, id))
}

func (s *Store) GetUserByLogin(ctx context.Context, login string) (*User, error) {
	return scanUser(s.db.QueryRowContext(ctx, `SELECT `+userSelectCols+` FROM users WHERE login = ?`, strings.ToLower(strings.TrimSpace(login))))
}

func (s *Store) GetUserByGoogleSub(ctx context.Context, sub string) (*User, error) {
	return scanUser(s.db.QueryRowContext(ctx, `SELECT `+userSelectCols+` FROM users WHERE google_sub = ?`, strings.TrimSpace(sub)))
}

func (s *Store) GetUserByWallet(ctx context.Context, addr string) (*User, error) {
	return scanUser(s.db.QueryRowContext(ctx, `SELECT `+userSelectCols+` FROM users WHERE wallet_addr = ?`, addr))
}

func (s *Store) ListUsers(ctx context.Context) ([]User, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+userSelectCols+` FROM users ORDER BY created_at_utc ASC, id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *u)
	}
	return out, rows.Err()
}

func (s *Store) UpdateUserPinState(ctx context.Context, userID string, failed int, lockedUntil int64) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE users SET pin_failed_attempts = ?, pin_locked_until_utc = ?, updated_at_utc = ? WHERE id = ?`,
		failed, lockedUntil, time.Now().UTC().Unix(), userID,
	)
	return err
}

func (s *Store) ResetUserPin(ctx context.Context, userID string, pinHash string) error {
	res, err := s.db.ExecContext(ctx,
		`UPDATE users SET pin_hash = ?, pin_failed_attempts = 0, pin_locked_until_utc = 0, updated_at_utc = ? WHERE id = ?`,
		pinHash, time.Now().UTC().Unix(), userID,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) UpdateUserDailyLimit(ctx context.Context, userID string, limitUrub int64) error {
	res, err := s.db.ExecContext(ctx,
		`UPDATE users SET daily_limit_urub = ?, updated_at_utc = ? WHERE id = ?`,
		limitUrub, time.Now().UTC().Unix(), userID,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) CreateSession(ctx context.Context, tokenHash, userID string, expiresAt int64) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO sessions (token_hash, user_id, expires_at_utc, created_at_utc) VALUES (?, ?, ?, ?)`,
		tokenHash, userID, expiresAt, time.Now().UTC().Unix(),
	)
	return err
}

func (s *Store) GetUserBySession(ctx context.Context, tokenHash string, nowUnix int64) (*User, error) {
	var userID string
	var expiresAt int64
	err := s.db.QueryRowContext(ctx,
		`SELECT user_id, expires_at_utc FROM sessions WHERE token_hash = ?`, tokenHash,
	).Scan(&userID, &expiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if expiresAt <= nowUnix {
		_, _ = s.db.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, tokenHash)
		return nil, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) DeleteSession(ctx context.Context, tokenHash string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, tokenHash)
	return err
}

func (s *Store) SaveOAuthState(ctx context.Context, state, purpose, inviteCode string, expiresAt int64) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO oauth_states (state, purpose, invite_code, expires_at_utc) VALUES (?, ?, ?, ?)`,
		state, purpose, inviteCode, expiresAt,
	)
	return err
}

func (s *Store) ConsumeOAuthState(ctx context.Context, state string, nowUnix int64) (purpose, inviteCode string, err error) {
	var exp int64
	err = s.db.QueryRowContext(ctx,
		`SELECT purpose, invite_code, expires_at_utc FROM oauth_states WHERE state = ?`, state,
	).Scan(&purpose, &inviteCode, &exp)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", ErrNotFound
	}
	if err != nil {
		return "", "", err
	}
	_, _ = s.db.ExecContext(ctx, `DELETE FROM oauth_states WHERE state = ?`, state)
	if exp <= nowUnix {
		return "", "", ErrNotFound
	}
	return purpose, inviteCode, nil
}

func (s *Store) CreateInvite(ctx context.Context, inv Invite) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO invites (code, role, created_by, expires_at_utc, used_by, used_at_utc, created_at_utc) VALUES (?, ?, ?, ?, '', 0, ?)`,
		inv.Code, inv.Role, inv.CreatedBy, inv.ExpiresAtUTC, inv.CreatedAtUTC,
	)
	return err
}

func (s *Store) GetInvite(ctx context.Context, code string) (*Invite, error) {
	var inv Invite
	err := s.db.QueryRowContext(ctx,
		`SELECT code, role, created_by, expires_at_utc, used_by, used_at_utc, created_at_utc FROM invites WHERE code = ?`,
		strings.ToUpper(strings.TrimSpace(code)),
	).Scan(&inv.Code, &inv.Role, &inv.CreatedBy, &inv.ExpiresAtUTC, &inv.UsedBy, &inv.UsedAtUTC, &inv.CreatedAtUTC)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &inv, nil
}

func (s *Store) MarkInviteUsed(ctx context.Context, code, userID string, nowUnix int64) error {
	res, err := s.db.ExecContext(ctx,
		`UPDATE invites SET used_by = ?, used_at_utc = ? WHERE code = ? AND used_by = '' AND expires_at_utc > ?`,
		userID, nowUnix, strings.ToUpper(strings.TrimSpace(code)), nowUnix,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) ReserveInvite(ctx context.Context, code, reservationToken string, nowUnix int64) (*Invite, error) {
	norm := strings.ToUpper(strings.TrimSpace(code))
	res, err := s.db.ExecContext(ctx,
		`UPDATE invites SET used_by = ?, used_at_utc = ? WHERE code = ? AND used_by = '' AND expires_at_utc > ?`,
		reservationToken, nowUnix, norm, nowUnix,
	)
	if err != nil {
		return nil, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return nil, ErrNotFound
	}
	return s.GetInvite(ctx, norm)
}

func (s *Store) FinalizeInviteReservation(ctx context.Context, code, reservationToken, userID string, nowUnix int64) error {
	res, err := s.db.ExecContext(ctx,
		`UPDATE invites SET used_by = ?, used_at_utc = ? WHERE code = ? AND used_by = ?`,
		userID, nowUnix, strings.ToUpper(strings.TrimSpace(code)), reservationToken,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) ReleaseInviteReservation(ctx context.Context, code, reservationToken string) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE invites SET used_by = '', used_at_utc = 0 WHERE code = ? AND used_by = ?`,
		strings.ToUpper(strings.TrimSpace(code)), reservationToken,
	)
	return err
}

func (s *Store) ListInvites(ctx context.Context) ([]Invite, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT code, role, created_by, expires_at_utc, used_by, used_at_utc, created_at_utc FROM invites ORDER BY created_at_utc DESC`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Invite
	for rows.Next() {
		var inv Invite
		if err := rows.Scan(&inv.Code, &inv.Role, &inv.CreatedBy, &inv.ExpiresAtUTC, &inv.UsedBy, &inv.UsedAtUTC, &inv.CreatedAtUTC); err != nil {
			return nil, err
		}
		out = append(out, inv)
	}
	return out, rows.Err()
}

func (s *Store) ListCategories(ctx context.Context) ([]Category, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT category_id, title, kind, icon, color, is_archived FROM categories WHERE is_archived = 0 ORDER BY category_id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Category
	for rows.Next() {
		var c Category
		if err := rows.Scan(&c.CategoryID, &c.Title, &c.Kind, &c.Icon, &c.Color, &c.IsArchived); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) UpsertCategory(ctx context.Context, c Category) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO categories (category_id, title, kind, icon, color, is_archived)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(category_id) DO UPDATE SET title = excluded.title, kind = excluded.kind, icon = excluded.icon, color = excluded.color, is_archived = excluded.is_archived`,
		c.CategoryID, c.Title, c.Kind, c.Icon, c.Color, c.IsArchived,
	)
	return err
}

func (s *Store) GetSyncCursor(ctx context.Context) (SyncCursor, error) {
	var c SyncCursor
	err := s.db.QueryRowContext(ctx, `SELECT last_indexed_height, last_block_hash, updated_at_utc FROM sync_cursor WHERE singleton_id = 1`).
		Scan(&c.LastIndexedHeight, &c.LastBlockHash, &c.UpdatedAtUTC)
	return c, err
}

func (s *Store) SetSyncCursor(ctx context.Context, height int64, blockHash string) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE sync_cursor SET last_indexed_height = ?, last_block_hash = ?, updated_at_utc = ? WHERE singleton_id = 1`,
		height, blockHash, time.Now().UTC().Unix(),
	)
	return err
}

func (s *Store) ReconcileRollback(ctx context.Context, nodeHeight int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	now := time.Now().UTC().Unix()
	_, err = tx.ExecContext(ctx, `
		INSERT OR REPLACE INTO orphaned_annotations (tx_hash, msg_index, event_index, category_id, comment, tags_json, updated_by_addr, updated_at_utc, version, orphaned_at_utc)
		SELECT a.tx_hash, a.msg_index, a.event_index, a.category_id, a.comment, a.tags_json, a.updated_by_addr, a.updated_at_utc, a.version, ?
		FROM tx_annotations a
		WHERE EXISTS (SELECT 1 FROM tx_ledger l WHERE l.tx_hash = a.tx_hash AND l.msg_index = a.msg_index AND l.event_index = a.event_index AND l.height > ?)`,
		now, nodeHeight,
	)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM tx_ledger WHERE height > ?`, nodeHeight); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE sync_cursor SET last_indexed_height = ?, last_block_hash = '', updated_at_utc = ? WHERE singleton_id = 1`, nodeHeight, now); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) InsertLedgerEntries(ctx context.Context, entries []TxLedgerEntry, newHeight int64, blockHash string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	for _, e := range entries {
		_, err := tx.ExecContext(ctx, `
			INSERT OR IGNORE INTO tx_ledger (
				tx_hash, msg_index, event_index, height, block_hash, block_time_utc,
				op_kind, sender_addr, recipient_addr, denom, amount_raw, onchain_memo
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			e.TxHash, e.MsgIndex, e.EventIndex, e.Height, e.BlockHash, e.BlockTimeUTC,
			e.OpKind, e.SenderAddr, e.RecipientAddr, e.Denom, e.AmountRaw, e.OnchainMemo,
		)
		if err != nil {
			return err
		}
	}
	if newHeight > 0 {
		_, err := tx.ExecContext(ctx,
			`UPDATE sync_cursor SET last_indexed_height = ?, last_block_hash = ?, updated_at_utc = ? WHERE singleton_id = 1`,
			newHeight, blockHash, time.Now().UTC().Unix(),
		)
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

type LedgerFilter struct {
	Addr            string
	Denom           string
	OpKind          string
	Query           string
	ExcludeRates    bool
	RestrictToAddrs bool
	AllowedAddrs    []string
	Limit           int
}

func (s *Store) GetLedgerEntry(ctx context.Context, txHash string, msgIndex, eventIndex int) (*TxLedgerEntry, error) {
	var e TxLedgerEntry
	err := s.db.QueryRowContext(ctx, `
		SELECT tx_hash, msg_index, event_index, height, block_hash, block_time_utc,
		       op_kind, sender_addr, recipient_addr, denom, amount_raw, onchain_memo
		FROM tx_ledger
		WHERE tx_hash = ? AND msg_index = ? AND event_index = ?`,
		txHash, msgIndex, eventIndex,
	).Scan(
		&e.TxHash, &e.MsgIndex, &e.EventIndex, &e.Height, &e.BlockHash, &e.BlockTimeUTC,
		&e.OpKind, &e.SenderAddr, &e.RecipientAddr, &e.Denom, &e.AmountRaw, &e.OnchainMemo,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &e, nil
}

func (s *Store) ListLedger(ctx context.Context, limit int) ([]TxLedgerEntry, error) {
	return s.ListLedgerFiltered(ctx, LedgerFilter{Limit: limit})
}

func (s *Store) ListLedgerFiltered(ctx context.Context, f LedgerFilter) ([]TxLedgerEntry, error) {
	if f.RestrictToAddrs && len(f.AllowedAddrs) == 0 {
		return []TxLedgerEntry{}, nil
	}
	limit := f.Limit
	if limit <= 0 {
		limit = 200
	}
	if limit > 500 {
		limit = 500
	}

	var where []string
	var args []any

	addr := strings.TrimSpace(f.Addr)
	denom := strings.ToLower(strings.TrimSpace(f.Denom))
	opKind := strings.TrimSpace(f.OpKind)
	q := strings.ToLower(strings.TrimSpace(f.Query))

	if addr != "" && denom != "" {
		// Specific account statement (addr, denom):
		// include operations where (sender_addr = addr OR recipient_addr = addr) AND denom = targetDenom AND op_kind != 'rate_update';
		// for bonus account (addr, 'ubonus'), additionally include op_kind = 'bonus_convert' AND sender_addr = addr.
		if denom == DefaultBonusDenom {
			where = append(where, "(((l.sender_addr = ? OR l.recipient_addr = ?) AND l.denom = ? AND l.op_kind != 'rate_update') OR (l.op_kind = 'bonus_convert' AND l.sender_addr = ?))")
			args = append(args, addr, addr, denom, addr)
		} else {
			where = append(where, "((l.sender_addr = ? OR l.recipient_addr = ?) AND l.denom = ? AND l.op_kind != 'rate_update')")
			args = append(args, addr, addr, denom)
		}
	} else {
		if addr != "" {
			where = append(where, "(l.sender_addr = ? OR l.recipient_addr = ?)")
			args = append(args, addr, addr)
		}
		if denom != "" {
			if denom == DefaultBonusDenom {
				where = append(where, "(l.denom = ? OR l.op_kind = 'bonus_convert')")
				args = append(args, denom)
			} else {
				where = append(where, "l.denom = ?")
				args = append(args, denom)
			}
		}
		if f.ExcludeRates {
			where = append(where, "l.op_kind != 'rate_update'")
		}
	}

	if opKind != "" && opKind != "all" {
		where = append(where, "l.op_kind = ?")
		args = append(args, opKind)
	}
	if f.RestrictToAddrs {
		placeholders := make([]string, len(f.AllowedAddrs))
		for i, a := range f.AllowedAddrs {
			placeholders[i] = "?"
			args = append(args, a)
		}
		for _, a := range f.AllowedAddrs {
			args = append(args, a)
		}
		ph := strings.Join(placeholders, ",")
		where = append(where, fmt.Sprintf("(l.sender_addr IN (%s) OR l.recipient_addr IN (%s))", ph, ph))
	}

	query := `
		SELECT
			l.tx_hash, l.msg_index, l.event_index, l.height, l.block_hash, l.block_time_utc,
			l.op_kind, l.sender_addr, l.recipient_addr, l.denom, l.amount_raw, l.onchain_memo,
			COALESCE(a.category_id, ''), COALESCE(a.comment, ''), COALESCE(a.tags_json, '[]'),
			COALESCE(a.updated_by_addr, ''), COALESCE(a.updated_at_utc, 0), COALESCE(a.version, 0)
		FROM tx_ledger l
		LEFT JOIN tx_annotations a ON a.tx_hash = l.tx_hash AND a.msg_index = l.msg_index AND a.event_index = l.event_index`
	if len(where) > 0 {
		query += "\n\t\tWHERE " + strings.Join(where, " AND ")
	}
	query += "\n\t\tORDER BY l.height DESC, l.block_time_utc DESC, l.msg_index DESC, l.event_index DESC"
	if q == "" {
		query += "\n\t\tLIMIT ?"
		args = append(args, limit)
	}

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]TxLedgerEntry, 0)
	for rows.Next() {
		var e TxLedgerEntry
		if err := rows.Scan(
			&e.TxHash, &e.MsgIndex, &e.EventIndex, &e.Height, &e.BlockHash, &e.BlockTimeUTC,
			&e.OpKind, &e.SenderAddr, &e.RecipientAddr, &e.Denom, &e.AmountRaw, &e.OnchainMemo,
			&e.CategoryID, &e.Comment, &e.TagsJSON, &e.UpdatedBy, &e.UpdatedAtUTC, &e.Version,
		); err != nil {
			return nil, err
		}
		e.SenderAddrHex = appparams.TryBech32ToEIP55(e.SenderAddr)
		e.RecipientAddrHex = appparams.TryBech32ToEIP55(e.RecipientAddr)
		e.UpdatedByHex = appparams.TryBech32ToEIP55(e.UpdatedBy)
		if q != "" {
			if !strings.Contains(strings.ToLower(e.Comment), q) &&
				!strings.Contains(strings.ToLower(e.OnchainMemo), q) &&
				!strings.Contains(strings.ToLower(e.TxHash), q) &&
				!strings.Contains(strings.ToLower(e.SenderAddr), q) &&
				!strings.Contains(strings.ToLower(e.RecipientAddr), q) &&
				!strings.Contains(strings.ToLower(e.SenderAddrHex), q) &&
				!strings.Contains(strings.ToLower(e.RecipientAddrHex), q) {
				continue
			}
		}
		out = append(out, e)
		if len(out) >= limit {
			break
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(out) > 0 {
		if users, uErr := s.ListUsers(ctx); uErr == nil {
			names := make(map[string]string, len(users))
			for _, u := range users {
				names[u.WalletAddr] = u.DisplayName
			}
			for i := range out {
				if name, ok := names[out[i].SenderAddr]; ok {
					out[i].SenderName = name
				}
				if name, ok := names[out[i].RecipientAddr]; ok {
					out[i].RecipientName = name
				}
			}
		}
	}
	return out, nil
}

func (s *Store) UpsertAnnotation(
	ctx context.Context,
	txHash string,
	msgIndex int,
	categoryID string,
	comment string,
	tagsJSON string,
	editorAddr string,
	expectedVersion int64,
) (*TxAnnotation, error) {
	return s.UpsertAnnotationEvent(ctx, txHash, msgIndex, 0, categoryID, comment, tagsJSON, editorAddr, expectedVersion)
}

func (s *Store) UpsertAnnotationEvent(
	ctx context.Context,
	txHash string,
	msgIndex int,
	eventIndex int,
	categoryID string,
	comment string,
	tagsJSON string,
	editorAddr string,
	expectedVersion int64,
) (*TxAnnotation, error) {
	if tagsJSON == "" {
		tagsJSON = "[]"
	}
	var catVal any
	if strings.TrimSpace(categoryID) != "" {
		catVal = strings.TrimSpace(categoryID)
	}
	now := time.Now().UTC().Unix()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var cur TxAnnotation
	var curCat sql.NullString
	err = tx.QueryRowContext(ctx, `
		SELECT tx_hash, msg_index, event_index, category_id, comment, tags_json, updated_by_addr, updated_at_utc, version
		FROM tx_annotations WHERE tx_hash = ? AND msg_index = ? AND event_index = ?`,
		txHash, msgIndex, eventIndex,
	).Scan(&cur.TxHash, &cur.MsgIndex, &cur.EventIndex, &curCat, &cur.Comment, &cur.TagsJSON, &cur.UpdatedByAddr, &cur.UpdatedAtUTC, &cur.Version)

	if errors.Is(err, sql.ErrNoRows) {
		if expectedVersion != 0 {
			return nil, ErrVersionConflict
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO tx_annotations (tx_hash, msg_index, event_index, category_id, comment, tags_json, updated_by_addr, updated_at_utc, version)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
			txHash, msgIndex, eventIndex, catVal, comment, tagsJSON, editorAddr, now,
		)
		if err != nil {
			return nil, err
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO tx_annotation_audit (tx_hash, msg_index, event_index, prev_category_id, new_category_id, prev_comment, new_comment, editor_addr, edited_at_utc)
			VALUES (?, ?, ?, NULL, ?, '', ?, ?, ?)`,
			txHash, msgIndex, eventIndex, catVal, comment, editorAddr, now,
		)
		if err != nil {
			return nil, err
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		return &TxAnnotation{
			TxHash:           txHash,
			MsgIndex:         msgIndex,
			EventIndex:       eventIndex,
			CategoryID:       strings.TrimSpace(categoryID),
			Comment:          comment,
			TagsJSON:         tagsJSON,
			UpdatedByAddr:    editorAddr,
			UpdatedByAddrHex: appparams.TryBech32ToEIP55(editorAddr),
			UpdatedAtUTC:     now,
			Version:          1,
		}, nil
	}
	if err != nil {
		return nil, err
	}

	cur.CategoryID = curCat.String
	cur.UpdatedByAddrHex = appparams.TryBech32ToEIP55(cur.UpdatedByAddr)
	if cur.Version != expectedVersion {
		return &cur, ErrVersionConflict
	}

	res, err := tx.ExecContext(ctx, `
		UPDATE tx_annotations
		SET category_id = ?, comment = ?, tags_json = ?, updated_by_addr = ?, updated_at_utc = ?, version = version + 1
		WHERE tx_hash = ? AND msg_index = ? AND event_index = ? AND version = ?`,
		catVal, comment, tagsJSON, editorAddr, now, txHash, msgIndex, eventIndex, expectedVersion,
	)
	if err != nil {
		return nil, err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return &cur, ErrVersionConflict
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO tx_annotation_audit (tx_hash, msg_index, event_index, prev_category_id, new_category_id, prev_comment, new_comment, editor_addr, edited_at_utc)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		txHash, msgIndex, eventIndex, curCat, catVal, cur.Comment, comment, editorAddr, now,
	)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	return &TxAnnotation{
		TxHash:           txHash,
		MsgIndex:         msgIndex,
		EventIndex:       eventIndex,
		CategoryID:       strings.TrimSpace(categoryID),
		Comment:          comment,
		TagsJSON:         tagsJSON,
		UpdatedByAddr:    editorAddr,
		UpdatedByAddrHex: appparams.TryBech32ToEIP55(editorAddr),
		UpdatedAtUTC:     now,
		Version:          expectedVersion + 1,
	}, nil
}

func PeriodBounds(period string, ref time.Time, loc *time.Location) (fromUTC, toUTC, prevFromUTC, prevToUTC int64) {
	if loc == nil {
		loc = time.UTC
	}
	local := ref.In(loc)
	y, m, d := local.Date()

	switch period {
	case "week":
		wd := int(local.Weekday())
		if wd == 0 {
			wd = 7
		}
		monday := time.Date(y, m, d-(wd-1), 0, 0, 0, 0, loc)
		nextMonday := monday.AddDate(0, 0, 7)
		prevMonday := monday.AddDate(0, 0, -7)
		return monday.UTC().Unix(), nextMonday.UTC().Unix(), prevMonday.UTC().Unix(), monday.UTC().Unix()
	case "year":
		start := time.Date(y, time.January, 1, 0, 0, 0, 0, loc)
		end := start.AddDate(1, 0, 0)
		prevStart := start.AddDate(-1, 0, 0)
		return start.UTC().Unix(), end.UTC().Unix(), prevStart.UTC().Unix(), start.UTC().Unix()
	default:
		start := time.Date(y, m, 1, 0, 0, 0, 0, loc)
		end := start.AddDate(0, 1, 0)
		prevStart := start.AddDate(0, -1, 0)
		return start.UTC().Unix(), end.UTC().Unix(), prevStart.UTC().Unix(), start.UTC().Unix()
	}
}

func (s *Store) BuildReport(ctx context.Context, period, slice, targetAddr string, ref time.Time, loc *time.Location) (*SpendingReport, error) {
	return s.BuildReportForRole(ctx, period, slice, targetAddr, true, ref, loc)
}

func (s *Store) BuildReportForRole(ctx context.Context, period, slice, targetAddr string, includeAdmin bool, ref time.Time, loc *time.Location) (*SpendingReport, error) {
	if period != "week" && period != "month" && period != "year" {
		period = "month"
	}
	if slice != "self" && slice != "relative" && slice != "family" {
		slice = "family"
	}
	fromUTC, toUTC, prevFromUTC, prevToUTC := PeriodBounds(period, ref, loc)

	users, err := s.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	familyAddrs := make(map[string]User, len(users))
	visibleUsers := make([]User, 0, len(users))
	visibleAddrs := make(map[string]bool, len(users))
	for _, u := range users {
		familyAddrs[u.WalletAddr] = u
		if includeAdmin || u.Role != "admin" {
			visibleUsers = append(visibleUsers, u)
			visibleAddrs[u.WalletAddr] = true
		}
	}

	cats, err := s.ListCategories(ctx)
	if err != nil {
		return nil, err
	}
	catMap := make(map[string]Category, len(cats))
	for _, c := range cats {
		catMap[c.CategoryID] = c
	}

	isInternal := func(opKind, sender, recipient, catID string) bool {
		if opKind == "vault_deposit" || opKind == "vault_withdraw" || opKind == "interest_payout" ||
			opKind == "bonus_convert" || opKind == "task_reward" || opKind == "emission" {
			return true
		}
		if catID == "internal" || catID == "savings" || catID == "bonus" || catID == "emission" {
			return true
		}
		if opKind == "transfer" {
			_, sFam := familyAddrs[sender]
			_, rFam := familyAddrs[recipient]
			if sFam && rFam {
				return true
			}
		}
		return false
	}

	isExpense := func(opKind, sender, recipient, catID string) bool {
		if isInternal(opKind, sender, recipient, catID) {
			return false
		}
		if opKind == "expense" {
			return true
		}
		if opKind == "transfer" {
			_, sFam := familyAddrs[sender]
			return sFam
		}
		return false
	}

	queryPeriod := func(start, end int64) (total int64, excluded int64, byCat map[string]*ReportCategoryRow, byMember map[string]*ReportMemberRow, err error) {
		byCat = make(map[string]*ReportCategoryRow)
		byMember = make(map[string]*ReportMemberRow)
		for _, u := range visibleUsers {
			byMember[u.WalletAddr] = &ReportMemberRow{
				UserID:        u.ID,
				DisplayName:   u.DisplayName,
				Role:          u.Role,
				WalletAddr:    u.WalletAddr,
				WalletAddrHex: appparams.TryBech32ToEIP55(u.WalletAddr),
				AccentColor:   u.AccentColor,
			}
		}

		rows, err := s.db.QueryContext(ctx, `
			SELECT l.op_kind, l.sender_addr, l.recipient_addr, l.denom, l.amount_raw, COALESCE(a.category_id, '')
			FROM tx_ledger l
			LEFT JOIN tx_annotations a ON a.tx_hash = l.tx_hash AND a.msg_index = l.msg_index AND a.event_index = l.event_index
			WHERE l.block_time_utc >= ? AND l.block_time_utc < ? AND l.denom = ?`,
			start, end, DefaultRubDenom,
		)
		if err != nil {
			return 0, 0, nil, nil, err
		}
		defer rows.Close()

		for rows.Next() {
			var opKind, sender, recipient, denom, amountRaw, catID string
			if err := rows.Scan(&opKind, &sender, &recipient, &denom, &amountRaw, &catID); err != nil {
				return 0, 0, nil, nil, err
			}
			amt, parseErr := strconv.ParseInt(amountRaw, 10, 64)
			if parseErr != nil || amt <= 0 {
				continue
			}

			if isInternal(opKind, sender, recipient, catID) {
				if slice == "family" {
					if includeAdmin || visibleAddrs[sender] || visibleAddrs[recipient] {
						excluded += amt
					}
				} else if sender == targetAddr {
					excluded += amt
				}
				continue
			}
			if !isExpense(opKind, sender, recipient, catID) {
				continue
			}
			if !includeAdmin && !visibleAddrs[sender] {
				continue
			}

			if mRow, ok := byMember[sender]; ok {
				mRow.TotalUrub += amt
				mRow.TxCount++
			}

			if (slice == "self" || slice == "relative") && targetAddr != "" && sender != targetAddr {
				continue
			}

			total += amt
			key := catID
			title := "Без категории"
			color := "#94a3b8"
			if key == "" {
				key = "uncategorized"
			} else if c, ok := catMap[key]; ok {
				title = c.Title
				color = c.Color
			}
			row, ok := byCat[key]
			if !ok {
				row = &ReportCategoryRow{
					CategoryID: key,
					Title:      title,
					Color:      color,
				}
				byCat[key] = row
			}
			row.TotalUrub += amt
			row.TxCount++
		}
		return total, excluded, byCat, byMember, rows.Err()
	}

	total, excluded, byCat, byMember, err := queryPeriod(fromUTC, toUTC)
	if err != nil {
		return nil, err
	}
	prevTotal, _, _, _, err := queryPeriod(prevFromUTC, prevToUTC)
	if err != nil {
		return nil, err
	}

	catRows := make([]ReportCategoryRow, 0, len(byCat))
	for _, r := range byCat {
		if total > 0 {
			r.ShareBps = int((r.TotalUrub * 10000) / total)
		}
		catRows = append(catRows, *r)
	}

	memberRows := make([]ReportMemberRow, 0, len(visibleUsers))
	for _, u := range visibleUsers {
		if m, ok := byMember[u.WalletAddr]; ok {
			memberRows = append(memberRows, *m)
		}
	}

	tzName := "UTC"
	if loc != nil {
		tzName = loc.String()
	}

	return &SpendingReport{
		Period:           period,
		Slice:            slice,
		Timezone:         tzName,
		FromUTC:          fromUTC,
		ToUTC:            toUTC,
		TotalUrub:        total,
		PrevTotalUrub:    prevTotal,
		ExcludedInternal: excluded,
		Categories:       catRows,
		Members:          memberRows,
	}, nil
}
