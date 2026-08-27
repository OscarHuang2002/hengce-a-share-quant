from __future__ import annotations

import argparse
import json
import logging
import math
import mimetypes
import os
import sqlite3
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import webbrowser
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import contextmanager
from datetime import datetime, timedelta
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import akshare as ak
import baostock as bs
import requests


APP_NAME = "衡策A股量化研究系统"
APP_VERSION = "2.1.0"
DEFAULT_PORT = 18765
TASK_NAME = "HengCeQuantDailyUpdate"
DEFAULT_SYNC_TIME = "15:35"
SINA_MARKET_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "Market_Center.getHQNodeData"
)
SINA_COUNT_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "Market_Center.getHQNodeStockCount"
)
SINA_INDEX_URL = "https://hq.sinajs.cn/list=sh000001,sh000300,sz399006"

BAOSTOCK_SYMBOLS = {
    "sh.000001": ("000001", "上证指数", True),
    "sh.000300": ("000300", "沪深300", True),
    "sz.399006": ("399006", "创业板指", True),
    "sh.600519": ("600519", "贵州茅台", False),
    "sz.000858": ("000858", "五粮液", False),
    "sz.300750": ("300750", "宁德时代", False),
    "sh.601318": ("601318", "中国平安", False),
    "sz.002594": ("002594", "比亚迪", False),
    "sh.600900": ("600900", "长江电力", False),
    "sz.000333": ("000333", "美的集团", False),
    "sh.688981": ("688981", "中芯国际", False),
}


def resource_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS"))
    return Path(__file__).resolve().parent


def user_data_root() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    root = base / "HengCeQuant"
    root.mkdir(parents=True, exist_ok=True)
    return root


ROOT = user_data_root()
STATIC_ROOT = resource_root() / "static"
DB_PATH = ROOT / "market.db"
CONFIG_PATH = ROOT / "config.json"
LOG_PATH = ROOT / "logs" / "app.log"
LOG_PATH.parent.mkdir(parents=True, exist_ok=True)

logging.basicConfig(
    filename=LOG_PATH,
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
    encoding="utf-8",
)

sync_lock = threading.Lock()
sync_state: dict[str, Any] = {
    "running": False,
    "progress": 0,
    "message": "等待更新",
    "last_error": None,
}


def default_config() -> dict[str, Any]:
    return {
        "provider_order": ["akshare", "sina", "baostock"],
        "sync_time": DEFAULT_SYNC_TIME,
        "auto_update": True,
        "task_installed": False,
    }


def load_config() -> dict[str, Any]:
    config = default_config()
    if CONFIG_PATH.exists():
        try:
            loaded = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                config.update(loaded)
        except Exception:
            logging.exception("Unable to read config")
    return config


def save_config(config: dict[str, Any]) -> None:
    CONFIG_PATH.write_text(
        json.dumps(config, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


@contextmanager
def db_connect():
    connection = sqlite3.connect(DB_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA synchronous=NORMAL")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def init_db() -> None:
    with db_connect() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS quotes (
                symbol TEXT NOT NULL,
                trade_date TEXT NOT NULL,
                name TEXT NOT NULL,
                price REAL,
                change_pct REAL,
                open REAL,
                high REAL,
                low REAL,
                prev_close REAL,
                volume REAL,
                amount REAL,
                turnover REAL,
                pe REAL,
                pb REAL,
                total_mv REAL,
                circulating_mv REAL,
                market TEXT,
                source TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (symbol, trade_date)
            );

            CREATE INDEX IF NOT EXISTS quotes_trade_date_idx
            ON quotes (trade_date DESC);

            CREATE INDEX IF NOT EXISTS quotes_amount_idx
            ON quotes (trade_date, amount DESC);

            CREATE TABLE IF NOT EXISTS industries (
                name TEXT NOT NULL,
                trade_date TEXT NOT NULL,
                latest REAL,
                change_pct REAL,
                total_mv REAL,
                turnover REAL,
                up_count INTEGER,
                down_count INTEGER,
                leader TEXT,
                leader_change REAL,
                source TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (name, trade_date)
            );

            CREATE TABLE IF NOT EXISTS indices (
                symbol TEXT NOT NULL,
                trade_date TEXT NOT NULL,
                name TEXT NOT NULL,
                price REAL,
                change_pct REAL,
                open REAL,
                high REAL,
                low REAL,
                volume REAL,
                amount REAL,
                source TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (symbol, trade_date)
            );

            CREATE TABLE IF NOT EXISTS sync_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                provider TEXT,
                status TEXT NOT NULL,
                quote_count INTEGER DEFAULT 0,
                industry_count INTEGER DEFAULT 0,
                error_message TEXT
            );

            CREATE TABLE IF NOT EXISTS app_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS watchlist_items (
                symbol TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                industry TEXT NOT NULL DEFAULT '',
                signal_price REAL NOT NULL,
                open_price REAL NOT NULL,
                current_price REAL NOT NULL,
                checks_json TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_watchlist_status
            ON watchlist_items(status);

            CREATE TABLE IF NOT EXISTS reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                trade_date TEXT NOT NULL,
                stock_name TEXT NOT NULL,
                market_state TEXT NOT NULL,
                result_pct REAL NOT NULL,
                drawdown_pct REAL NOT NULL,
                hold_days INTEGER NOT NULL,
                reason TEXT NOT NULL DEFAULT '—',
                note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_reviews_trade_date
            ON reviews(trade_date DESC);

            CREATE TABLE IF NOT EXISTS backtest_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                params_json TEXT NOT NULL,
                metrics_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS daily_reports (
                report_date TEXT PRIMARY KEY,
                markdown TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )
        initialized = db.execute(
            "SELECT value FROM app_meta WHERE key='workspace_initialized'"
        ).fetchone()
        if not initialized:
            now = datetime.now().isoformat(timespec="seconds")
            db.executemany(
                """
                INSERT INTO watchlist_items (
                    symbol, name, industry, signal_price, open_price,
                    current_price, checks_json, status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    ("300308", "中际旭创", "通信设备", 171.28, 172.60, 176.42, "[true,true,true,true,true]", "承接确认", now, now),
                    ("002371", "北方华创", "半导体", 339.75, 341.20, 348.16, "[true,true,true,true,false]", "继续观察", now, now),
                    ("300750", "宁德时代", "电池", 265.40, 261.90, 268.75, "[false,true,true,true,true]", "继续观察", now, now),
                ],
            )
            db.execute(
                "INSERT INTO app_meta(key, value) VALUES('workspace_initialized', ?)",
                (now,),
            )
        db.execute("PRAGMA optimize")


def number(value: Any, default: float | None = None) -> float | None:
    if value is None or value == "" or value == "-":
        return default
    try:
        parsed = float(value)
        return parsed if math.isfinite(parsed) else default
    except (TypeError, ValueError):
        return default


def integer(value: Any, default: int = 0) -> int:
    parsed = number(value)
    return int(parsed) if parsed is not None else default


def market_for_symbol(symbol: str) -> str:
    if symbol.startswith(("60", "68")):
        return "SH"
    if symbol.startswith(("00", "30")):
        return "SZ"
    if symbol.startswith(("43", "83", "87", "92")):
        return "BJ"
    return ""


def upsert_quotes(rows: list[tuple[Any, ...]]) -> int:
    if not rows:
        return 0
    with db_connect() as db:
        db.executemany(
            """
            INSERT INTO quotes (
                symbol, trade_date, name, price, change_pct, open, high, low,
                prev_close, volume, amount, turnover, pe, pb, total_mv,
                circulating_mv, market, source, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(symbol, trade_date) DO UPDATE SET
                name=excluded.name,
                price=excluded.price,
                change_pct=excluded.change_pct,
                open=excluded.open,
                high=excluded.high,
                low=excluded.low,
                prev_close=excluded.prev_close,
                volume=excluded.volume,
                amount=excluded.amount,
                turnover=excluded.turnover,
                pe=excluded.pe,
                pb=excluded.pb,
                total_mv=excluded.total_mv,
                circulating_mv=excluded.circulating_mv,
                market=excluded.market,
                source=excluded.source,
                updated_at=excluded.updated_at
            """,
            rows,
        )
    return len(rows)


def sync_akshare() -> tuple[int, int]:
    now = datetime.now()
    trade_date = now.strftime("%Y-%m-%d")
    updated_at = now.isoformat(timespec="seconds")

    sync_state.update(progress=10, message="正在获取沪深京 A 股行情")
    stock_df = ak.stock_zh_a_spot_em()
    if stock_df is None or stock_df.empty:
        raise RuntimeError("AKShare 未返回股票行情")

    quote_rows: list[tuple[Any, ...]] = []
    for record in stock_df.to_dict(orient="records"):
        symbol = str(record.get("代码", "")).strip()
        name = str(record.get("名称", "")).strip()
        if not symbol or not name:
            continue
        quote_rows.append(
            (
                symbol,
                trade_date,
                name,
                number(record.get("最新价")),
                number(record.get("涨跌幅")),
                number(record.get("今开")),
                number(record.get("最高")),
                number(record.get("最低")),
                number(record.get("昨收")),
                number(record.get("成交量")),
                number(record.get("成交额")),
                number(record.get("换手率")),
                number(record.get("市盈率-动态")),
                number(record.get("市净率")),
                number(record.get("总市值")),
                number(record.get("流通市值")),
                market_for_symbol(symbol),
                "AKShare",
                updated_at,
            )
        )

    quote_count = upsert_quotes(quote_rows)
    sync_state.update(progress=58, message=f"已写入 {quote_count:,} 只股票")

    industry_count = 0
    try:
        industry_df = ak.stock_board_industry_name_em()
        industry_rows: list[tuple[Any, ...]] = []
        for record in industry_df.to_dict(orient="records"):
            name = str(record.get("板块名称", "")).strip()
            if not name:
                continue
            industry_rows.append(
                (
                    name,
                    trade_date,
                    number(record.get("最新价")),
                    number(record.get("涨跌幅")),
                    number(record.get("总市值")),
                    number(record.get("换手率")),
                    integer(record.get("上涨家数")),
                    integer(record.get("下跌家数")),
                    str(record.get("领涨股票", "")).strip(),
                    number(record.get("领涨股票-涨跌幅")),
                    "AKShare",
                    updated_at,
                )
            )
        with db_connect() as db:
            db.executemany(
                """
                INSERT INTO industries (
                    name, trade_date, latest, change_pct, total_mv, turnover,
                    up_count, down_count, leader, leader_change, source, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(name, trade_date) DO UPDATE SET
                    latest=excluded.latest,
                    change_pct=excluded.change_pct,
                    total_mv=excluded.total_mv,
                    turnover=excluded.turnover,
                    up_count=excluded.up_count,
                    down_count=excluded.down_count,
                    leader=excluded.leader,
                    leader_change=excluded.leader_change,
                    source=excluded.source,
                    updated_at=excluded.updated_at
                """,
                industry_rows,
            )
        industry_count = len(industry_rows)
    except Exception:
        logging.exception("AKShare industry sync failed")

    sync_state.update(progress=78, message="正在更新主要指数")
    try:
        index_df = ak.stock_zh_index_spot_em(symbol="沪深重要指数")
        index_rows: list[tuple[Any, ...]] = []
        for record in index_df.to_dict(orient="records"):
            symbol = str(record.get("代码", "")).strip()
            name = str(record.get("名称", "")).strip()
            if not symbol or not name:
                continue
            index_rows.append(
                (
                    symbol,
                    trade_date,
                    name,
                    number(record.get("最新价")),
                    number(record.get("涨跌幅")),
                    number(record.get("今开")),
                    number(record.get("最高")),
                    number(record.get("最低")),
                    number(record.get("成交量")),
                    number(record.get("成交额")),
                    "AKShare",
                    updated_at,
                )
            )
        with db_connect() as db:
            db.executemany(
                """
                INSERT INTO indices (
                    symbol, trade_date, name, price, change_pct, open, high,
                    low, volume, amount, source, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(symbol, trade_date) DO UPDATE SET
                    name=excluded.name,
                    price=excluded.price,
                    change_pct=excluded.change_pct,
                    open=excluded.open,
                    high=excluded.high,
                    low=excluded.low,
                    volume=excluded.volume,
                    amount=excluded.amount,
                    source=excluded.source,
                    updated_at=excluded.updated_at
                """,
                index_rows,
            )
    except Exception:
        logging.exception("AKShare index sync failed")

    return quote_count, industry_count


def sync_baostock() -> tuple[int, int]:
    sync_state.update(progress=12, message="正在连接 BaoStock 免费日线")
    login_result = bs.login()
    if login_result.error_code != "0":
        raise RuntimeError(login_result.error_msg or "BaoStock 登录失败")

    now = datetime.now()
    end_date = now.strftime("%Y-%m-%d")
    start_date = (now - timedelta(days=15)).strftime("%Y-%m-%d")
    updated_at = now.isoformat(timespec="seconds")
    quote_rows: list[tuple[Any, ...]] = []
    index_rows: list[tuple[Any, ...]] = []

    try:
        for position, (bs_code, (symbol, name, is_index)) in enumerate(BAOSTOCK_SYMBOLS.items()):
            sync_state.update(
                progress=15 + int(position / len(BAOSTOCK_SYMBOLS) * 68),
                message=f"正在更新 {name}",
            )
            result = bs.query_history_k_data_plus(
                bs_code,
                "date,code,open,high,low,close,preclose,volume,amount,pctChg,turn",
                start_date=start_date,
                end_date=end_date,
                frequency="d",
                adjustflag="2",
            )
            if result.error_code != "0":
                continue
            latest: list[str] | None = None
            while result.next():
                latest = result.get_row_data()
            if not latest:
                continue
            trade_date, _, open_v, high_v, low_v, close_v, prev_close, volume, amount, pct_chg, turn = latest
            if is_index:
                index_rows.append(
                    (
                        symbol,
                        trade_date,
                        name,
                        number(close_v),
                        number(pct_chg),
                        number(open_v),
                        number(high_v),
                        number(low_v),
                        number(volume),
                        number(amount),
                        "BaoStock",
                        updated_at,
                    )
                )
            else:
                quote_rows.append(
                    (
                        symbol,
                        trade_date,
                        name,
                        number(close_v),
                        number(pct_chg),
                        number(open_v),
                        number(high_v),
                        number(low_v),
                        number(prev_close),
                        number(volume),
                        number(amount),
                        number(turn),
                        None,
                        None,
                        None,
                        None,
                        market_for_symbol(symbol),
                        "BaoStock",
                        updated_at,
                    )
                )

        quote_count = upsert_quotes(quote_rows)
        if index_rows:
            with db_connect() as db:
                db.executemany(
                    """
                    INSERT INTO indices (
                        symbol, trade_date, name, price, change_pct, open, high,
                        low, volume, amount, source, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(symbol, trade_date) DO UPDATE SET
                        name=excluded.name,
                        price=excluded.price,
                        change_pct=excluded.change_pct,
                        open=excluded.open,
                        high=excluded.high,
                        low=excluded.low,
                        volume=excluded.volume,
                        amount=excluded.amount,
                        source=excluded.source,
                        updated_at=excluded.updated_at
                    """,
                    index_rows,
                )
        return quote_count, 0
    finally:
        bs.logout()


def sync_sina() -> tuple[int, int]:
    """Download a full A-share closing snapshot from Sina's free public feed."""
    now = datetime.now()
    updated_at = now.isoformat(timespec="seconds")
    headers = {
        "User-Agent": "Mozilla/5.0",
        "Referer": "https://finance.sina.com.cn/",
    }

    def get_with_retry(
        url: str,
        *,
        params: dict[str, Any] | None = None,
        timeout: int = 25,
    ) -> requests.Response:
        last_error: Exception | None = None
        for attempt in range(4):
            try:
                response = requests.get(
                    url,
                    params=params,
                    headers=headers,
                    timeout=timeout,
                )
                response.raise_for_status()
                return response
            except requests.RequestException as error:
                last_error = error
                if attempt < 3:
                    time.sleep(0.7 * (attempt + 1))
        raise RuntimeError(f"新浪行情请求失败：{last_error}") from last_error

    sync_state.update(progress=12, message="正在连接新浪免费行情")
    index_response = get_with_retry(SINA_INDEX_URL, timeout=20)
    index_text = index_response.content.decode("gb18030", errors="replace")
    index_rows: list[tuple[Any, ...]] = []
    trade_dates: list[str] = []
    for line in index_text.splitlines():
        if '="' not in line:
            continue
        variable, payload = line.split('="', 1)
        fields = payload.rsplit('"', 1)[0].split(",")
        if len(fields) <= 30:
            continue
        market_symbol = variable.rsplit("_", 1)[-1]
        symbol = market_symbol[2:] if len(market_symbol) > 2 else market_symbol
        trade_date = fields[30].strip()
        try:
            datetime.strptime(trade_date, "%Y-%m-%d")
        except ValueError:
            continue
        price = number(fields[3])
        prev_close = number(fields[2])
        change_pct = (
            (price - prev_close) / prev_close * 100
            if price is not None and prev_close not in (None, 0)
            else None
        )
        trade_dates.append(trade_date)
        index_rows.append(
            (
                symbol,
                trade_date,
                fields[0],
                price,
                change_pct,
                number(fields[1]),
                number(fields[4]),
                number(fields[5]),
                number(fields[8]),
                number(fields[9]),
                "Sina Finance",
                updated_at,
            )
        )
    if not trade_dates:
        raise RuntimeError("新浪指数行情未返回有效交易日期")
    trade_date = max(trade_dates)

    count_response = get_with_retry(
        SINA_COUNT_URL,
        params={"node": "hs_a"},
        timeout=20,
    )
    total = int(count_response.json())
    if total <= 0:
        raise RuntimeError("新浪行情未返回股票数量")

    page_size = 100
    page_count = math.ceil(total / page_size)

    def fetch_page(page: int) -> list[dict[str, Any]]:
        response = get_with_retry(
            SINA_MARKET_URL,
            params={
                "page": page,
                "num": page_size,
                "sort": "symbol",
                "asc": 1,
                "node": "hs_a",
                "symbol": "",
            },
            timeout=25,
        )
        payload = response.json()
        if not isinstance(payload, list):
            raise RuntimeError(f"新浪行情第 {page} 页格式异常")
        return payload

    records: list[dict[str, Any]] = []
    completed = 0
    with ThreadPoolExecutor(max_workers=6) as executor:
        futures = {
            executor.submit(fetch_page, page): page
            for page in range(1, page_count + 1)
        }
        for future in as_completed(futures):
            records.extend(future.result())
            completed += 1
            sync_state.update(
                progress=15 + int(completed / page_count * 65),
                message=f"正在获取全市场行情 {completed}/{page_count}",
            )

    quote_rows: list[tuple[Any, ...]] = []
    seen: set[str] = set()
    for record in records:
        symbol = str(record.get("code", "")).strip()
        name = str(record.get("name", "")).strip()
        if not symbol or not name or symbol in seen:
            continue
        seen.add(symbol)
        total_mv = number(record.get("mktcap"))
        circulating_mv = number(record.get("nmc"))
        quote_rows.append(
            (
                symbol,
                trade_date,
                name,
                number(record.get("trade")),
                number(record.get("changepercent")),
                number(record.get("open")),
                number(record.get("high")),
                number(record.get("low")),
                number(record.get("settlement")),
                number(record.get("volume")),
                number(record.get("amount")),
                number(record.get("turnoverratio")),
                number(record.get("per")),
                number(record.get("pb")),
                total_mv * 10000 if total_mv is not None else None,
                circulating_mv * 10000 if circulating_mv is not None else None,
                market_for_symbol(symbol),
                "Sina Finance",
                updated_at,
            )
        )

    quote_count = len(quote_rows)
    if quote_count < max(1000, int(total * 0.9)):
        raise RuntimeError(
            f"新浪行情记录不完整：预期约 {total} 条，实际 {quote_count} 条"
        )
    quote_count = upsert_quotes(quote_rows)

    sync_state.update(progress=86, message="正在更新主要指数")
    try:
        if index_rows:
            with db_connect() as db:
                db.executemany(
                    """
                    INSERT INTO indices (
                        symbol, trade_date, name, price, change_pct, open, high,
                        low, volume, amount, source, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(symbol, trade_date) DO UPDATE SET
                        name=excluded.name,
                        price=excluded.price,
                        change_pct=excluded.change_pct,
                        open=excluded.open,
                        high=excluded.high,
                        low=excluded.low,
                        volume=excluded.volume,
                        amount=excluded.amount,
                        source=excluded.source,
                        updated_at=excluded.updated_at
                    """,
                    index_rows,
                )
    except Exception:
        logging.exception("Sina index sync failed")

    return quote_count, 0


def perform_sync() -> bool:
    if not sync_lock.acquire(blocking=False):
        return False
    sync_state.update(running=True, progress=2, message="正在准备更新", last_error=None)
    started_at = datetime.now().isoformat(timespec="seconds")
    run_id = 0
    with db_connect() as db:
        cursor = db.execute(
            "INSERT INTO sync_runs (started_at, status) VALUES (?, ?)",
            (started_at, "running"),
        )
        run_id = int(cursor.lastrowid)

    provider = None
    try:
        config = load_config()
        errors: list[str] = []
        for provider_name in config.get(
            "provider_order", ["akshare", "sina", "baostock"]
        ):
            try:
                if provider_name == "akshare":
                    quote_count, industry_count = sync_akshare()
                    provider = "AKShare"
                elif provider_name == "sina":
                    quote_count, industry_count = sync_sina()
                    provider = "Sina Finance"
                elif provider_name == "baostock":
                    quote_count, industry_count = sync_baostock()
                    provider = "BaoStock"
                else:
                    continue
                if quote_count <= 0:
                    raise RuntimeError("行情源未返回有效记录")
                finished_at = datetime.now().isoformat(timespec="seconds")
                with db_connect() as db:
                    db.execute(
                        """
                        UPDATE sync_runs
                        SET finished_at=?, provider=?, status='success',
                            quote_count=?, industry_count=?
                        WHERE id=?
                        """,
                        (finished_at, provider, quote_count, industry_count, run_id),
                    )
                sync_state.update(
                    progress=100,
                    message=f"更新完成 · {quote_count:,} 条行情",
                    last_error=None,
                )
                logging.info("Sync completed via %s: %s quotes", provider, quote_count)
                return True
            except Exception as error:
                logging.exception("Provider %s failed", provider_name)
                errors.append(f"{provider_name}: {error}")

        raise RuntimeError("；".join(errors) or "所有免费行情源均不可用")
    except Exception as error:
        message = str(error)
        finished_at = datetime.now().isoformat(timespec="seconds")
        with db_connect() as db:
            db.execute(
                """
                UPDATE sync_runs
                SET finished_at=?, provider=?, status='failed', error_message=?
                WHERE id=?
                """,
                (finished_at, provider, message[:1200], run_id),
            )
        sync_state.update(progress=0, message="更新失败，将保留现有数据", last_error=message)
        logging.error("Sync failed: %s", message)
        return False
    finally:
        sync_state["running"] = False
        sync_lock.release()


def latest_sync() -> dict[str, Any] | None:
    with db_connect() as db:
        row = db.execute(
            """
            SELECT started_at, finished_at, provider, status, quote_count,
                   industry_count, error_message
            FROM sync_runs
            ORDER BY id DESC
            LIMIT 1
            """
        ).fetchone()
    return dict(row) if row else None


def latest_trade_date(table: str) -> str | None:
    if table not in {"quotes", "industries", "indices"}:
        raise ValueError("Unsupported table")
    with db_connect() as db:
        row = db.execute(f"SELECT MAX(trade_date) AS trade_date FROM {table}").fetchone()
    return row["trade_date"] if row and row["trade_date"] else None


def percentile(values: list[float], value: float) -> float:
    if not values:
        return 50
    below = sum(1 for item in values if item <= value)
    return below / len(values) * 100


def api_stocks(limit: int = 50) -> dict[str, Any]:
    trade_date = latest_trade_date("quotes")
    if not trade_date:
        return {"trade_date": None, "items": []}
    with db_connect() as db:
        rows = db.execute(
            """
            SELECT *
            FROM quotes
            WHERE trade_date=? AND price IS NOT NULL
              AND name NOT LIKE '%ST%'
              AND name NOT LIKE '%退%'
            ORDER BY COALESCE(amount, 0) DESC
            LIMIT 1200
            """,
            (trade_date,),
        ).fetchall()

    changes = [float(row["change_pct"] or 0) for row in rows]
    amounts = [float(row["amount"] or 0) for row in rows]
    items: list[dict[str, Any]] = []
    for row in rows:
        change = float(row["change_pct"] or 0)
        amount = float(row["amount"] or 0)
        turnover = float(row["turnover"] or 0)
        momentum = percentile(changes, change)
        liquidity = percentile(amounts, amount)
        heat_penalty = max(abs(change) - 7, 0) * 4 + max(turnover - 18, 0) * 1.2
        score = round(max(35, min(96, momentum * 0.52 + liquidity * 0.34 + 16 - heat_penalty)))
        risk = "高" if abs(change) >= 8.5 or turnover >= 22 else "中" if abs(change) >= 6 or turnover >= 14 else "低"
        signal = "过热观察" if risk == "高" else "放量走强" if change >= 3 else "趋势确认" if change >= 0 else "承接观察"
        items.append(
            {
                "code": row["symbol"],
                "name": row["name"],
                "industry": row["market"] + " A股" if row["market"] else "A股",
                "price": round(float(row["price"] or 0), 2),
                "change": round(change, 2),
                "score": score,
                "trend": round(min(96, max(35, momentum))),
                "industryRank": 0,
                "acceptance": round(max(38, min(94, score - heat_penalty / 2))),
                "risk": risk,
                "signal": signal,
            }
        )

    items.sort(key=lambda item: (item["risk"] == "高", -item["score"]))
    return {"trade_date": trade_date, "items": items[:limit]}


def api_industries(limit: int = 40) -> dict[str, Any]:
    trade_date = latest_trade_date("industries")
    if not trade_date:
        return {"trade_date": None, "items": []}
    with db_connect() as db:
        rows = db.execute(
            """
            SELECT *
            FROM industries
            WHERE trade_date=?
            ORDER BY COALESCE(change_pct, -999) DESC
            LIMIT ?
            """,
            (trade_date, limit),
        ).fetchall()
    items = []
    for rank, row in enumerate(rows, start=1):
        up_count = int(row["up_count"] or 0)
        down_count = int(row["down_count"] or 0)
        total = up_count + down_count
        breadth = round(up_count / total * 100) if total else 50
        change = float(row["change_pct"] or 0)
        score = round(max(30, min(96, 58 + change * 8 + (breadth - 50) * 0.45)))
        risk = "高" if change >= 6 or breadth <= 25 else "中" if change >= 4 or breadth <= 40 else "低"
        items.append(
            {
                "name": row["name"],
                "change": round(change, 2),
                "rank": rank,
                "breadth": breadth,
                "volume": round(float(row["turnover"] or 0), 2),
                "days": 1,
                "score": score,
                "risk": risk,
                "leader": row["leader"] or "",
            }
        )
    return {"trade_date": trade_date, "items": items}


def api_overview() -> dict[str, Any]:
    trade_date = latest_trade_date("quotes")
    if not trade_date:
        return {"trade_date": None, "indices": [], "market": None}
    with db_connect() as db:
        aggregate = db.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN change_pct > 0 THEN 1 ELSE 0 END) AS up_count,
                SUM(CASE WHEN change_pct < 0 THEN 1 ELSE 0 END) AS down_count,
                SUM(COALESCE(amount, 0)) AS total_amount,
                AVG(change_pct) AS avg_change
            FROM quotes
            WHERE trade_date=?
            """,
            (trade_date,),
        ).fetchone()
        index_date = latest_trade_date("indices")
        indices = (
            db.execute(
                """
                SELECT symbol, name, price, change_pct, amount
                FROM indices
                WHERE trade_date=?
                ORDER BY amount DESC
                LIMIT 8
                """,
                (index_date,),
            ).fetchall()
            if index_date
            else []
        )
    market = dict(aggregate) if aggregate else None
    if market:
        market["total_amount"] = round(float(market["total_amount"] or 0), 2)
        market["avg_change"] = round(float(market["avg_change"] or 0), 2)
    return {
        "trade_date": trade_date,
        "indices": [dict(row) for row in indices],
        "market": market,
    }


def workspace_payload() -> dict[str, Any]:
    with db_connect() as db:
        watch_rows = db.execute(
            """
            SELECT symbol, name, industry, signal_price, open_price,
                   current_price, checks_json, status
            FROM watchlist_items
            ORDER BY created_at ASC
            """
        ).fetchall()
        review_rows = db.execute(
            """
            SELECT id, trade_date, stock_name, market_state, result_pct,
                   drawdown_pct, hold_days, reason, note
            FROM reviews
            ORDER BY trade_date DESC, id DESC
            """
        ).fetchall()
        latest_backtest = db.execute(
            """
            SELECT id, created_at, params_json, metrics_json
            FROM backtest_runs
            ORDER BY id DESC
            LIMIT 1
            """
        ).fetchone()

    watchlist = []
    for row in watch_rows:
        try:
            checks = json.loads(row["checks_json"])
        except (TypeError, json.JSONDecodeError):
            checks = [False] * 5
        watchlist.append(
            {
                "code": row["symbol"],
                "name": row["name"],
                "industry": row["industry"],
                "signalPrice": row["signal_price"],
                "open": row["open_price"],
                "current": row["current_price"],
                "checks": checks,
                "status": row["status"],
            }
        )

    reviews = [
        {
            "id": row["id"],
            "date": row["trade_date"],
            "name": row["stock_name"],
            "state": row["market_state"],
            "result": row["result_pct"],
            "drawdown": row["drawdown_pct"],
            "hold": row["hold_days"],
            "reason": row["reason"],
            "note": row["note"],
        }
        for row in review_rows
    ]
    backtest = None
    if latest_backtest:
        backtest = {
            "id": latest_backtest["id"],
            "createdAt": latest_backtest["created_at"],
            "params": json.loads(latest_backtest["params_json"]),
            "metrics": json.loads(latest_backtest["metrics_json"]),
        }
    return {"watchlist": watchlist, "reviews": reviews, "backtest": backtest}


def save_watchlist_item(payload: dict[str, Any]) -> dict[str, Any]:
    code = str(payload.get("code", "")).strip()
    name = str(payload.get("name", "")).strip()
    if not code or not name:
        raise ValueError("股票代码和名称不能为空")
    checks = payload.get("checks", [True] * 5)
    if not isinstance(checks, list) or len(checks) != 5:
        raise ValueError("承接检查项格式无效")
    status = str(payload.get("status", "等待 T+1")).strip()
    if status not in {"等待 T+1", "继续观察", "承接确认"}:
        raise ValueError("观察状态无效")
    now = datetime.now().isoformat(timespec="seconds")
    with db_connect() as db:
        db.execute(
            """
            INSERT INTO watchlist_items (
                symbol, name, industry, signal_price, open_price,
                current_price, checks_json, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(symbol) DO UPDATE SET
                name=excluded.name,
                industry=excluded.industry,
                signal_price=excluded.signal_price,
                open_price=excluded.open_price,
                current_price=excluded.current_price,
                checks_json=excluded.checks_json,
                status=excluded.status,
                updated_at=excluded.updated_at
            """,
            (
                code,
                name,
                str(payload.get("industry", "")).strip(),
                number(payload.get("signalPrice"), 0),
                number(payload.get("open"), 0),
                number(payload.get("current"), 0),
                json.dumps([bool(item) for item in checks]),
                status,
                now,
                now,
            ),
        )
    return {"saved": True, "code": code, "status": status}


def exclude_watchlist_item(code: str) -> dict[str, Any]:
    with db_connect() as db:
        cursor = db.execute("DELETE FROM watchlist_items WHERE symbol=?", (code,))
    return {"excluded": True, "code": code, "removed": cursor.rowcount > 0}


def save_review(payload: dict[str, Any]) -> dict[str, Any]:
    review_id = integer(payload.get("id"), 0)
    trade_date = str(payload.get("date", "")).strip()
    stock_name = str(payload.get("name", "")).strip()
    market_state = str(payload.get("state", "S2")).strip()
    if not trade_date or not stock_name:
        raise ValueError("日期和股票名称不能为空")
    datetime.strptime(trade_date, "%Y-%m-%d")
    if market_state not in {"S0", "S1", "S2", "S3", "S4"}:
        raise ValueError("市场状态无效")
    result_pct = number(payload.get("result"))
    drawdown_pct = number(payload.get("drawdown"))
    hold_days = integer(payload.get("hold"), 1)
    if result_pct is None or drawdown_pct is None or hold_days < 1:
        raise ValueError("收益、最大浮亏或持有天数无效")
    reason = str(payload.get("reason", "—")).strip() or "—"
    note = str(payload.get("note", "")).strip()
    now = datetime.now().isoformat(timespec="seconds")
    with db_connect() as db:
        if review_id:
            cursor = db.execute(
                """
                UPDATE reviews
                SET trade_date=?, stock_name=?, market_state=?, result_pct=?,
                    drawdown_pct=?, hold_days=?, reason=?, note=?, updated_at=?
                WHERE id=?
                """,
                (trade_date, stock_name, market_state, result_pct, drawdown_pct, hold_days, reason, note, now, review_id),
            )
            if cursor.rowcount == 0:
                raise ValueError("复盘记录不存在")
        else:
            cursor = db.execute(
                """
                INSERT INTO reviews (
                    trade_date, stock_name, market_state, result_pct,
                    drawdown_pct, hold_days, reason, note, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (trade_date, stock_name, market_state, result_pct, drawdown_pct, hold_days, reason, note, now, now),
            )
            review_id = int(cursor.lastrowid)
    return {"saved": True, "id": review_id}


def save_backtest(payload: dict[str, Any]) -> dict[str, Any]:
    params = payload.get("params")
    metrics = payload.get("metrics")
    if not isinstance(params, dict) or not isinstance(metrics, dict):
        raise ValueError("回测参数或结果格式无效")
    now = datetime.now().isoformat(timespec="seconds")
    with db_connect() as db:
        cursor = db.execute(
            "INSERT INTO backtest_runs(created_at, params_json, metrics_json) VALUES (?, ?, ?)",
            (
                now,
                json.dumps(params, ensure_ascii=False),
                json.dumps(metrics, ensure_ascii=False),
            ),
        )
    return {"saved": True, "id": int(cursor.lastrowid), "createdAt": now}


def generate_today_report() -> dict[str, Any]:
    overview = api_overview()
    workspace = workspace_payload()
    report_date = overview.get("trade_date") or datetime.now().date().isoformat()
    market = overview.get("market") or {}
    indices = overview.get("indices") or []
    watchlist = workspace["watchlist"]
    reviews = workspace["reviews"]
    lines = [
        f"# 衡策 A 股每日研究报告 · {report_date}",
        "",
        "> 本报告由本地行情与研究记录自动生成，仅供研究，不构成投资建议。",
        "",
        "## 市场概况",
        "",
        f"- 股票样本：{integer(market.get('total')):,} 只",
        f"- 上涨 / 下跌：{integer(market.get('up_count')):,} / {integer(market.get('down_count')):,}",
        f"- 平均涨跌幅：{number(market.get('avg_change'), 0):+.2f}%",
        f"- 总成交额：{number(market.get('total_amount'), 0) / 100000000:.2f} 亿元",
        "",
        "## 主要指数",
        "",
    ]
    if indices:
        for item in indices[:5]:
            lines.append(
                f"- {item['name']}：{number(item['price'], 0):.2f}（{number(item['change_pct'], 0):+.2f}%）"
            )
    else:
        lines.append("- 暂无指数数据")
    lines.extend(["", "## T+1 观察池", ""])
    if watchlist:
        for item in watchlist:
            lines.append(f"- {item['name']}（{item['code']}）：{item['status']}")
    else:
        lines.append("- 当前观察池为空")
    lines.extend(["", "## 最近复盘", ""])
    if reviews:
        for item in reviews[:5]:
            lines.append(
                f"- {item['date']} {item['name']}：{item['result']:+.2f}% · {item['reason']}"
            )
    else:
        lines.append("- 暂无复盘记录")
    backtest = workspace.get("backtest")
    lines.extend(["", "## 最近回测", ""])
    if backtest:
        metrics = backtest["metrics"]
        lines.append(
            f"- 年化收益 {number(metrics.get('annualized'), 0):.1f}% · 最大回撤 {number(metrics.get('drawdown'), 0):.1f}% · 胜率 {number(metrics.get('winRate'), 0):.1f}%"
        )
    else:
        lines.append("- 尚未运行自定义回测")
    markdown = "\n".join(lines) + "\n"
    now = datetime.now().isoformat(timespec="seconds")
    with db_connect() as db:
        db.execute(
            """
            INSERT INTO daily_reports(report_date, markdown, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(report_date) DO UPDATE SET
                markdown=excluded.markdown,
                updated_at=excluded.updated_at
            """,
            (report_date, markdown, now, now),
        )
    return {"reportDate": report_date, "markdown": markdown, "generatedAt": now}


def status_payload() -> dict[str, Any]:
    sync = latest_sync()
    quote_date = latest_trade_date("quotes")
    with db_connect() as db:
        quote_count = db.execute("SELECT COUNT(*) AS count FROM quotes").fetchone()["count"]
    config = load_config()
    return {
        "app": APP_NAME,
        "version": APP_VERSION,
        "mode": "live" if quote_count else "waiting",
        "provider": sync.get("provider") if sync and sync.get("status") == "success" else None,
        "last_sync": sync.get("finished_at") if sync else None,
        "latest_trade_date": quote_date,
        "quote_count": quote_count,
        "sync_time": config.get("sync_time", DEFAULT_SYNC_TIME),
        "auto_update": bool(config.get("auto_update", True)),
        "task_installed": bool(config.get("task_installed", False)),
        "sync": dict(sync_state),
        "database": str(DB_PATH),
    }


def run_sync_async() -> None:
    if sync_state["running"]:
        return
    threading.Thread(target=perform_sync, daemon=True, name="market-sync").start()


def maybe_startup_sync() -> None:
    sync = latest_sync()
    today = datetime.now().date().isoformat()
    last_success = sync and sync.get("status") == "success" and str(sync.get("finished_at", "")).startswith(today)
    if not last_success:
        run_sync_async()


def scheduler_loop() -> None:
    last_trigger_date: str | None = None
    while True:
        config = load_config()
        now = datetime.now()
        trigger = str(config.get("sync_time", DEFAULT_SYNC_TIME))
        date_key = now.date().isoformat()
        if (
            config.get("auto_update", True)
            and now.weekday() < 5
            and now.strftime("%H:%M") >= trigger
            and last_trigger_date != date_key
        ):
            last_trigger_date = date_key
            run_sync_async()
        time.sleep(30)


def install_scheduled_task(executable: Path) -> bool:
    config = load_config()
    if config.get("task_installed"):
        return True
    command = f'"{executable}" --sync-only'
    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        result = subprocess.run(
            [
                "schtasks.exe",
                "/Create",
                "/TN",
                TASK_NAME,
                "/TR",
                command,
                "/SC",
                "WEEKLY",
                "/D",
                "MON,TUE,WED,THU,FRI",
                "/ST",
                DEFAULT_SYNC_TIME,
                "/RL",
                "LIMITED",
                "/F",
            ],
            capture_output=True,
            text=True,
            timeout=20,
            creationflags=creation_flags,
        )
        if result.returncode == 0:
            config["task_installed"] = True
            save_config(config)
            logging.info("Scheduled task installed")
            return True
        logging.warning("Scheduled task install failed: %s", result.stderr)
    except Exception:
        logging.exception("Scheduled task install failed")
    return False


class AppHandler(SimpleHTTPRequestHandler):
    server_version = "HengCeQuant/2.1"

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(STATIC_ROOT), **kwargs)

    def log_message(self, format_string: str, *args: Any) -> None:
        logging.info("HTTP " + format_string, *args)

    def json_response(self, payload: Any, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/status":
            self.json_response(status_payload())
            return
        if parsed.path == "/api/market/overview":
            self.json_response(api_overview())
            return
        if parsed.path == "/api/stocks":
            query = urllib.parse.parse_qs(parsed.query)
            limit = max(1, min(200, integer(query.get("limit", ["50"])[0], 50)))
            self.json_response(api_stocks(limit))
            return
        if parsed.path == "/api/industries":
            self.json_response(api_industries())
            return
        if parsed.path == "/api/workspace":
            self.json_response(workspace_payload())
            return
        if parsed.path == "/api/settings":
            config = load_config()
            self.json_response(
                {
                    "provider_order": config.get(
                        "provider_order", ["akshare", "sina", "baostock"]
                    ),
                    "sync_time": config.get("sync_time", DEFAULT_SYNC_TIME),
                    "auto_update": config.get("auto_update", True),
                }
            )
            return
        if parsed.path == "/health":
            self.json_response({"ok": True, "version": APP_VERSION})
            return
        if parsed.path == "/":
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/sync":
            if sync_state["running"]:
                self.json_response({"accepted": False, "message": "更新任务正在运行"}, HTTPStatus.CONFLICT)
            else:
                run_sync_async()
                self.json_response({"accepted": True, "message": "已开始更新"}, HTTPStatus.ACCEPTED)
            return
        if parsed.path == "/api/settings":
            try:
                payload = self.read_json()
                config = load_config()
                providers = payload.get("provider_order")
                if isinstance(providers, list):
                    clean = [
                        item
                        for item in providers
                        if item in {"akshare", "sina", "baostock"}
                    ]
                    if clean:
                        config["provider_order"] = clean
                sync_time = str(payload.get("sync_time", config.get("sync_time", DEFAULT_SYNC_TIME)))
                datetime.strptime(sync_time, "%H:%M")
                config["sync_time"] = sync_time
                config["auto_update"] = bool(payload.get("auto_update", True))
                save_config(config)
                self.json_response({"saved": True, "settings": config})
            except Exception as error:
                self.json_response({"saved": False, "error": str(error)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed.path == "/api/watchlist":
            try:
                self.json_response(save_watchlist_item(self.read_json()))
            except Exception as error:
                self.json_response({"saved": False, "error": str(error)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed.path == "/api/watchlist/exclude":
            try:
                code = str(self.read_json().get("code", "")).strip()
                if not code:
                    raise ValueError("股票代码不能为空")
                self.json_response(exclude_watchlist_item(code))
            except Exception as error:
                self.json_response({"excluded": False, "error": str(error)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed.path == "/api/reviews":
            try:
                self.json_response(save_review(self.read_json()))
            except Exception as error:
                self.json_response({"saved": False, "error": str(error)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed.path == "/api/backtest/run":
            try:
                self.json_response(save_backtest(self.read_json()))
            except Exception as error:
                self.json_response({"saved": False, "error": str(error)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed.path == "/api/report/today":
            try:
                self.json_response(generate_today_report())
            except Exception as error:
                logging.exception("Daily report generation failed")
                self.json_response({"generated": False, "error": str(error)}, HTTPStatus.INTERNAL_SERVER_ERROR)
            return
        self.json_response({"error": "Not found"}, HTTPStatus.NOT_FOUND)


def run_server(port: int) -> int:
    if not STATIC_ROOT.exists():
        raise RuntimeError(f"缺少桌面静态资源：{STATIC_ROOT}")

    init_db()
    if getattr(sys, "frozen", False):
        install_scheduled_task(Path(sys.executable).resolve())
    threading.Thread(target=scheduler_loop, daemon=True, name="scheduler").start()
    if os.environ.get("HENGCE_SKIP_STARTUP_SYNC") != "1":
        maybe_startup_sync()

    url = f"http://127.0.0.1:{port}/"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), AppHandler)
    except OSError:
        if os.environ.get("HENGCE_NO_BROWSER") != "1":
            webbrowser.open(url)
        return 0

    if os.environ.get("HENGCE_NO_BROWSER") != "1":
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    logging.info("Desktop server listening on %s", url)
    try:
        server.serve_forever(poll_interval=0.4)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=APP_NAME)
    parser.add_argument("--sync-only", action="store_true")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args()

    try:
        init_db()
        if args.sync_only:
            return 0 if perform_sync() else 2
        return run_server(args.port)
    except Exception as error:
        logging.error("Fatal error: %s\n%s", error, traceback.format_exc())
        if not args.sync_only:
            try:
                import ctypes

                ctypes.windll.user32.MessageBoxW(
                    None,
                    f"启动失败：{error}\n日志位置：{LOG_PATH}",
                    APP_NAME,
                    0x10,
                )
            except Exception:
                pass
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
