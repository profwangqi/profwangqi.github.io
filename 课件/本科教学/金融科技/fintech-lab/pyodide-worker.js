/* Dedicated Web Worker running Python via Pyodide WebAssembly */

let pyodide = null
let initPromise = null
let zhFontLoaded = false

const SCU_QUANT_SOURCE = `
import hashlib
import numpy as np
import pandas as pd

SCU_PALETTE = ["#9E1F24", "#4A5568", "#B88A32", "#2B6CB0", "#2F855A", "#7B341E"]

STOCK_PROFILES = {
    "600519.SH": ("Kweichow Moutai Style", 1680.0, 0.00045, 0.015, 0.25),
    "300750.SZ": ("CATL Growth Style", 210.0, 0.00055, 0.022, 0.35),
    "000001.SZ": ("Ping An Bank Value Style", 12.5, 0.00015, 0.014, -0.18),
    "601318.SH": ("Ping An Insurance Style", 48.0, 0.00025, 0.016, 0.12),
    "000858.SZ": ("Wuliangye Consumer Style", 145.0, 0.00032, 0.017, 0.18),
    "600036.SH": ("CMB Bank Quality Style", 35.0, 0.00028, 0.014, 0.10),
    "600900.SH": ("Yangtze Power Utility Style", 26.0, 0.00035, 0.009, 0.05),
    "002594.SZ": ("BYD Auto Trend Style", 240.0, 0.00050, 0.021, 0.30),
}


def apply_scu_style():
    try:
        import os
        import matplotlib as mpl
        from matplotlib import font_manager

        zh_path = "/home/pyodide/scu-zh.otf"
        if os.path.exists(zh_path):
            font_manager.fontManager.addfont(zh_path)
            zh_name = font_manager.FontProperties(fname=zh_path).get_name()
            mpl.rcParams["font.family"] = "sans-serif"
            mpl.rcParams["font.sans-serif"] = [zh_name, "DejaVu Sans"]
            mpl.rcParams["font.weight"] = "normal"

        mpl.rcParams["axes.unicode_minus"] = False
        mpl.rcParams["axes.prop_cycle"] = mpl.cycler(color=SCU_PALETTE)
        mpl.rcParams["axes.edgecolor"] = "#CBD5E1"
        mpl.rcParams["axes.grid"] = True
        mpl.rcParams["grid.alpha"] = 0.28
        mpl.rcParams["grid.linestyle"] = "--"
        mpl.rcParams["figure.facecolor"] = "#FFFFFF"
        mpl.rcParams["axes.facecolor"] = "#FCFBFA"
        mpl.rcParams["axes.titlesize"] = 11.5
        mpl.rcParams["axes.titleweight"] = "normal"
        mpl.rcParams["axes.labelsize"] = 9.5
        mpl.rcParams["xtick.labelsize"] = 8.5
        mpl.rcParams["ytick.labelsize"] = 8.5
        mpl.rcParams["legend.frameon"] = True
        mpl.rcParams["legend.facecolor"] = "#FFFFFF"
        mpl.rcParams["legend.edgecolor"] = "#E2E8F0"
        mpl.rcParams["legend.fontsize"] = 8.5
    except Exception:
        pass


def _seed_from_str(text):
    digest = hashlib.md5(text.encode("utf-8")).hexdigest()
    return int(digest[:8], 16)


def load_stock(symbol="600519.SH", days=450):
    """Load deterministic realistic A-share style OHLCV daily market DataFrame."""
    if symbol in STOCK_PROFILES:
        _, p0, mu, sigma, regime_amp = STOCK_PROFILES[symbol]
    else:
        p0, mu, sigma, regime_amp = 42.0, 0.0003, 0.018, 0.22

    rng = np.random.default_rng(_seed_from_str(f"scu_stock_{symbol}_{days}"))
    dates = pd.bdate_range(end="2026-06-30", periods=days)

    # Multi-frequency macro cycle + GARCH-like volatility clustering
    t = np.linspace(0, 1, days)
    cycle = regime_amp * (
        0.0014 * np.sin(2 * np.pi * 2.3 * t + 0.5)
        + 0.0009 * np.cos(2 * np.pi * 5.1 * t)
    )
    vol = np.full(days, sigma)
    eps = rng.normal(0, 1, days)
    rets = np.zeros(days)
    for i in range(1, days):
        vol[i] = np.sqrt(0.08 * sigma**2 + 0.84 * vol[i - 1]**2 + 0.08 * (rets[i - 1] ** 2))
        if symbol == "000001.SZ":
            # Gentle mean-reverting oscillation around slow drift
            mean_rev = -0.04 * np.sum(rets[max(0, i - 10):i])
            rets[i] = mu + cycle[i] + mean_rev + vol[i] * eps[i]
        else:
            trend_inertia = 0.08 * rets[i - 1]
            rets[i] = mu + cycle[i] + trend_inertia + vol[i] * eps[i]

    rets = np.clip(rets, -0.098, 0.098)
    close = p0 * np.exp(np.cumsum(rets))
    open_px = close * (1.0 + rng.normal(0, 0.004, days))
    spread = np.abs(rng.normal(0.009, 0.005, days))
    high = np.maximum(open_px, close) * (1.0 + spread)
    low = np.minimum(open_px, close) * (1.0 - spread * 0.95)
    base_vol = 2.5e6 if p0 > 100 else 1.8e7
    volume = (base_vol * np.exp(0.35 * np.abs(eps) + 0.4 * (rets > 0.015))).astype(int)

    df = pd.DataFrame(
        {
            "open": np.round(open_px, 2),
            "high": np.round(high, 2),
            "low": np.round(low, 2),
            "close": np.round(close, 2),
            "volume": volume,
        },
        index=dates,
    )
    df.index.name = "date"
    return df


def load_market_panel(n_stocks=16, days=500):
    """Generate correlated multi-stock daily closing prices with market + sector + momentum factors."""
    rng = np.random.default_rng(202605)
    dates = pd.bdate_range(end="2026-06-30", periods=days)
    tickers = [
        "600519.SH", "300750.SZ", "000001.SZ", "601318.SH",
        "000858.SZ", "600036.SH", "600900.SH", "002594.SZ",
        "601012.SH", "000333.SZ", "600276.SH", "300059.SZ",
        "601888.SH", "002415.SZ", "600030.SH", "603288.SH",
        "000651.SZ", "601166.SH", "002475.SZ", "600887.SH",
    ]
    cols = [tickers[i] if i < len(tickers) else f"60{1000+i}.SH" for i in range(n_stocks)]

    mkt = rng.normal(0.00028, 0.0115, days)
    n_sectors = 4
    sectors = rng.normal(0.0, 0.0075, size=(days, n_sectors))
    # Persistent sector drift cycles so cross-sectional momentum exhibits realistic rotation
    t = np.linspace(0, 1, days)
    for s in range(n_sectors):
        sectors[:, s] += 0.0014 * np.sin(2 * np.pi * (1.8 + 0.4 * s) * t + s * 1.3)

    panel = {}
    for i, col in enumerate(cols):
        sec_idx = i % n_sectors
        beta = rng.uniform(0.75, 1.35)
        idio = rng.normal(0.0, 0.011, days)
        # Mild persistent stock alpha wave
        alpha_wave = 0.0009 * np.sin(2 * np.pi * 2.1 * t + i * 0.8)
        r = np.clip(beta * mkt + 0.85 * sectors[:, sec_idx] + alpha_wave + idio, -0.098, 0.098)
        p0 = rng.uniform(15.0, 160.0)
        panel[col] = np.round(p0 * np.exp(np.cumsum(r)), 2)

    df = pd.DataFrame(panel, index=dates)
    df.index.name = "date"
    return df


def load_fundamentals(n_stocks=80):
    """Generate PIT fundamental cross-sectional dataset with value, quality, growth & forward 60d returns."""
    rng = np.random.default_rng(202609)
    industries = ["Technology", "Consumer", "Healthcare", "Financials", "Industrials", "Energy"]
    ind = rng.choice(industries, size=n_stocks)

    roe = np.clip(rng.normal(0.14, 0.065, n_stocks), -0.05, 0.38)
    growth = np.clip(rng.normal(0.16, 0.14, n_stocks), -0.25, 0.65)
    debt_ratio = np.clip(rng.normal(0.45, 0.16, n_stocks), 0.10, 0.88)
    pe_ttm = np.clip(18.0 + 35.0 * growth - 25.0 * debt_ratio + rng.normal(0, 10.0, n_stocks), 6.0, 85.0)
    pb = np.clip(pe_ttm * np.maximum(roe, 0.04) * rng.uniform(0.85, 1.15, n_stocks), 0.6, 14.0)
    mkt_cap = np.round(np.exp(rng.normal(5.2, 1.1, n_stocks)), 1)  # in 100M RMB

    # Realistic noisy factor signal in 60-day forward returns
    ep = 1.0 / pe_ttm
    z_ep = (ep - ep.mean()) / ep.std()
    z_roe = (roe - roe.mean()) / roe.std()
    z_g = (growth - growth.mean()) / growth.std()
    z_debt = (debt_ratio - debt_ratio.mean()) / debt_ratio.std()

    signal = 0.022 * z_ep + 0.025 * z_roe + 0.018 * z_g - 0.012 * z_debt + 0.010 * (z_roe * z_g)
    fwd_ret = signal + rng.normal(0.015, 0.068, n_stocks)

    return pd.DataFrame(
        {
            "ts_code": [f"{600001 + i}.SH" if i % 2 == 0 else f"{300001 + i}.SZ" for i in range(n_stocks)],
            "industry": ind,
            "pe_ttm": np.round(pe_ttm, 2),
            "pb": np.round(pb, 2),
            "roe": np.round(roe, 4),
            "revenue_growth": np.round(growth, 4),
            "debt_ratio": np.round(debt_ratio, 4),
            "mkt_cap": mkt_cap,
            "fwd_ret_60d": np.round(fwd_ret, 4),
        }
    )


def load_credit_data(n=1500):
    """Generate realistic consumer credit default dataset for scorecard & ML risk modeling."""
    rng = np.random.default_rng(202611)
    age = rng.integers(22, 62, size=n)
    income = np.round(np.exp(rng.normal(9.45, 0.55, size=n)), 0)  # monthly RMB
    debt_ratio = np.clip(rng.beta(2.4, 3.8, size=n), 0.03, 0.95)
    credit_history_months = rng.integers(6, 180, size=n)
    overdue_times = rng.poisson(0.55, size=n)
    loan_amount = np.round(np.clip(income * rng.uniform(1.5, 10.0, size=n), 5000, 400000), -2)

    logit = (
        -2.25
        + 3.15 * (debt_ratio - 0.38)
        + 0.88 * overdue_times
        - 0.014 * (credit_history_months - 48)
        - 0.65 * np.log(income / 12000.0)
        + 0.35 * (loan_amount / (income * 12.0))
        - 0.015 * (age - 35)
        + rng.normal(0, 0.55, size=n)
    )
    prob = 1.0 / (1.0 + np.exp(-logit))
    default = (rng.random(n) < prob).astype(int)

    return pd.DataFrame(
        {
            "age": age,
            "income": income,
            "debt_ratio": np.round(debt_ratio, 4),
            "credit_history_months": credit_history_months,
            "overdue_times": overdue_times,
            "loan_amount": loan_amount,
            "default": default,
        }
    )


def backtest_signals(df, signal_col="signal", fee=0.0003):
    """Strict zero-look-ahead vectorized backtest shifting signal by 1 bar."""
    out = df.copy()
    out["bench_ret"] = out["close"].pct_change().fillna(0.0)
    out["position"] = out[signal_col].shift(1).fillna(0.0)
    out["turnover"] = out["position"].diff().abs().fillna(0.0)
    out["strat_ret"] = out["position"] * out["bench_ret"] - fee * out["turnover"]
    out["strat_nav"] = (1.0 + out["strat_ret"]).cumprod()
    out["bench_nav"] = (1.0 + out["bench_ret"]).cumprod()
    out["drawdown"] = out["strat_nav"] / out["strat_nav"].cummax() - 1.0
    return out


def calc_metrics(nav):
    """Compute core annualized performance metrics from a cumulative NAV series."""
    nav = pd.Series(nav).dropna()
    rets = nav.pct_change().dropna()
    n_days = max(len(rets), 1)
    total_ret = float(nav.iloc[-1] / nav.iloc[0] - 1.0)
    ann_ret = float((nav.iloc[-1] / nav.iloc[0]) ** (252.0 / n_days) - 1.0)
    ann_vol = float(rets.std() * np.sqrt(252.0)) if len(rets) > 1 else 0.0
    sharpe = float((ann_ret - 0.02) / ann_vol) if ann_vol > 1e-12 else 0.0
    dd = nav / nav.cummax() - 1.0
    max_dd = float(dd.min())
    calmar = float(ann_ret / abs(max_dd)) if abs(max_dd) > 1e-12 else 0.0
    active = rets[rets != 0]
    win_rate = float((active > 0).mean()) if len(active) > 0 else 0.0
    return {
        "total_return": total_ret,
        "ann_return": ann_ret,
        "ann_vol": ann_vol,
        "sharpe": sharpe,
        "max_drawdown": max_dd,
        "calmar": calmar,
        "win_rate": win_rate,
    }


def print_metrics(metrics, title="策略绩效评估"):
    print(f"================ {title} ================")
    print(f"  累计收益率 (Total Return) : {metrics['total_return']*100:+8.2f}%")
    print(f"  年化收益率 (Ann. Return)  : {metrics['ann_return']*100:+8.2f}%")
    print(f"  年化波动率 (Ann. Vol)     : {metrics['ann_vol']*100:8.2f}%")
    print(f"  夏普比率   (Sharpe Ratio) : {metrics['sharpe']:8.2f}")
    print(f"  最大回撤   (Max Drawdown) : {metrics['max_drawdown']*100:8.2f}%")
    print(f"  卡玛比率   (Calmar Ratio) : {metrics['calmar']:8.2f}")
    print(f"  日胜率     (Daily WinRate): {metrics['win_rate']*100:8.2f}%")
`

async function initPyodide() {
  if (pyodide) return pyodide
  if (initPromise) return initPromise

  initPromise = (async () => {
    self.postMessage({ type: 'status', state: 'loading', message: '正在加载 Python 3.12 运行时（首次约 3-6 秒）...' })

    let indexURL = 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/'
    try {
      importScripts('https://cdn.jsdelivr.net/pyodide/v0.27.5/full/pyodide.js')
    } catch {
      indexURL = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/'
      importScripts('https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js')
    }

    const instance = await loadPyodide({ indexURL })

    self.postMessage({ type: 'status', state: 'installing', message: '正在装载基础科学计算库（NumPy / Pandas）...' })
    await instance.loadPackage(['numpy', 'pandas'])

    // Write built-in scu_quant helper module into virtual FS
    instance.FS.writeFile('/home/pyodide/scu_quant.py', SCU_QUANT_SOURCE, { encoding: 'utf8' })

    // Ensure /home/pyodide is at the front of sys.path
    instance.runPython(`
import sys
if '/home/pyodide' not in sys.path:
    sys.path.insert(0, '/home/pyodide')
`)

    pyodide = instance
    self.postMessage({ type: 'status', state: 'ready', message: 'Python 3.12 引擎就绪' })
    return instance
  })()

  try {
    return await initPromise
  } catch (err) {
    initPromise = null
    throw err
  }
}

async function ensureChineseFont(instance) {
  if (zhFontLoaded) return
  try {
    const fontUrl = new URL('./fonts/scu-zh.otf', self.location.href)
    const resp = await fetch(fontUrl)
    if (resp.ok) {
      const buf = new Uint8Array(await resp.arrayBuffer())
      instance.FS.writeFile('/home/pyodide/scu-zh.otf', buf)
      zhFontLoaded = true
    }
  } catch {
    // fallback cleanly if font fetch fails offline
  }
}

async function ensurePackagesForCode(instance, code) {
  const needed = []
  const needsMpl = /\bmatplotlib\b|\bpyplot\b|\bplt\b/.test(code)
  if (needsMpl) needed.push('matplotlib')
  if (/\bscipy\b/.test(code)) needed.push('scipy')
  if (/\bsklearn\b|\bscikit-learn\b/.test(code)) needed.push('scikit-learn')

  if (needed.length > 0) {
    self.postMessage({
      type: 'status',
      state: 'installing',
      message: `正在加载所需扩展库与中文字体：${needed.join(', ')}...`,
    })
    await Promise.all([
      instance.loadPackage(needed),
      needsMpl ? ensureChineseFont(instance) : Promise.resolve(),
    ])
  } else if (needsMpl) {
    await ensureChineseFont(instance)
  }

  try {
    await instance.loadPackagesFromImports(code)
  } catch {
    // Ignore local user module imports like custom_utils or scu_quant
  }
}

self.onmessage = async (event) => {
  const { id, type, code, userFiles } = event.data

  if (type === 'init') {
    try {
      await initPyodide()
      self.postMessage({ id, type: 'init_done', ok: true })
    } catch (err) {
      self.postMessage({ id, type: 'init_done', ok: false, error: String(err) })
    }
    return
  }

  if (type === 'run') {
    const start = performance.now()
    try {
      const instance = await initPyodide()

      // Sync user scripts from "我的脚本" into /home/pyodide so cross-file import works cleanly
      const syncedModules = []
      if (Array.isArray(userFiles)) {
        for (const f of userFiles) {
          if (f && typeof f.filename === 'string' && f.filename.endsWith('.py')) {
            const safeName = f.filename.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5.]/g, '_')
            instance.FS.writeFile(`/home/pyodide/${safeName}`, String(f.code || ''), { encoding: 'utf8' })
            syncedModules.push(safeName.replace(/\.py$/, ''))
          }
        }
      }

      await ensurePackagesForCode(instance, code)

      self.postMessage({ type: 'status', state: 'running', message: '正在执行 Python 脚本...' })

      instance.globals.set('__user_code__', code)
      instance.globals.set('__synced_mods__', syncedModules)

      const rawResult = await instance.runPythonAsync(`
import io, sys, base64, traceback, contextlib

# Invalidate cached user modules so edits to helper scripts take effect immediately
for _m in list(__synced_mods__):
    if _m in sys.modules:
        del sys.modules[_m]

__captured_figs__ = []

def __capture_all_figs__(plt_mod):
    for _fnum in list(plt_mod.get_fignums()):
        _fig = plt_mod.figure(_fnum)
        _buf = io.BytesIO()
        _fig.savefig(_buf, format='png', dpi=135, bbox_inches='tight', facecolor=_fig.get_facecolor())
        _buf.seek(0)
        __captured_figs__.append(base64.b64encode(_buf.read()).decode('ascii'))
    plt_mod.close('all')

try:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as _plt
    import scu_quant as _sq_style
    _sq_style.apply_scu_style()
    _plt.close('all')
    def _scu_show(*args, **kwargs):
        __capture_all_figs__(_plt)
    _plt.show = _scu_show
    __has_mpl__ = True
except Exception:
    __has_mpl__ = False

_stdout_buf = io.StringIO()
_stderr_buf = io.StringIO()
_exec_globals = {"__name__": "__main__"}

with contextlib.redirect_stdout(_stdout_buf), contextlib.redirect_stderr(_stderr_buf):
    try:
        exec(compile(__user_code__, "<workbench>", "exec"), _exec_globals)
    except Exception:
        traceback.print_exc()

if __has_mpl__:
    import matplotlib.pyplot as _plt2
    if _plt2.get_fignums():
        __capture_all_figs__(_plt2)

(__stdout_val__, __stderr_val__, __figs_val__) = (_stdout_buf.getvalue(), _stderr_buf.getvalue(), __captured_figs__)
import json as _json
_json.dumps({"stdout": __stdout_val__, "stderr": __stderr_val__, "figures": __figs_val__})
`)

      const parsed = JSON.parse(rawResult)
      const durationMs = Math.round(performance.now() - start)
      self.postMessage({ type: 'status', state: 'ready', message: 'Python 3.12 引擎就绪' })
      self.postMessage({
        id,
        type: 'run_result',
        stdout: parsed.stdout || '',
        stderr: parsed.stderr || '',
        figures: parsed.figures || [],
        durationMs,
      })
    } catch (err) {
      const durationMs = Math.round(performance.now() - start)
      self.postMessage({ type: 'status', state: 'error', message: '运行引擎遇到异常' })
      self.postMessage({
        id,
        type: 'run_result',
        stdout: '',
        stderr: String(err),
        figures: [],
        durationMs,
      })
    }
  }
}
