import React, { useState, useEffect, useRef } from 'react';
import { TrendingUp, TrendingDown, DollarSign, Activity, AlertCircle, Settings, Camera, BrainCircuit, Trash2 } from 'lucide-react';
import { GoogleGenAI, Type } from "@google/genai";

type Side = 'long' | 'short';

type Position = {
  id: string;
  symbol: string;
  side: Side;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  tp3: number;
  leverage: number;
  account: 'USDT' | 'USDC';
  size: number;
  initial_margin: number;
  notional: number;
  risk_amount: number;
  tp1_hit: boolean;
  tp2_hit: boolean;
  status: 'open' | 'closed';
  exit_price?: number;
  pnl?: number;
  roe?: number;
  closed_at?: string;
};

const TAKER_FEE = 0.0004; // Ajustado al 0.04% estándar de Binance
const RISK_PER_TRADE = 0.01;
const MAX_TOTAL_RISK = 0.05;

type Account = {
  id: number;
  name: string;
  balance: number;
  positions: Position[];
  history: Position[];
};

export default function TradingEngine() {
  const [accounts, setAccounts] = useState<Account[]>(() => {
    const saved = localStorage.getItem('trading_accounts_v3');
    if (saved) return JSON.parse(saved);
    return [
      { id: 0, name: 'Principal', balance: 5000, positions: [], history: [] },
      { id: 1, name: 'Estrategia A', balance: 5000, positions: [], history: [] },
      { id: 2, name: 'Estrategia B', balance: 5000, positions: [], history: [] }
    ];
  });
  const [activeId, setActiveId] = useState(0);
  const [geminiKey, setGeminiKey] = useState(() => localStorage.getItem('gemini_api_key') || '');
  const [showSettings, setShowSettings] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const activeAccount = accounts.find(a => a.id === activeId) || accounts[0];
  const positions = activeAccount.positions;
  const history = activeAccount.history;
  const balances = { total: activeAccount.balance };

  const [isEditingBalance, setIsEditingBalance] = useState(false);
  const [editValue, setEditValue] = useState('');
  const [resetConfirm, setResetConfirm] = useState(false);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [isFetching, setIsFetching] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [side, setSide] = useState<Side>('long');
  const [entry, setEntry] = useState<number>(0);
  const [sl, setSl] = useState<number>(0);
  const [tp1, setTp1] = useState<number>(0);
  const [tp2, setTp2] = useState<number>(0);
  const [tp3, setTp3] = useState<number>(0);
  const [leverage, setLeverage] = useState<number>(5);
  const [percent, setPercent] = useState<number>(30);
  const [marketPrice, setMarketPrice] = useState<number | null>(null);

  const positionsRef = useRef(positions);
  const balancesRef = useRef(balances);
  const historyRef = useRef(history);
  const symbolRef = useRef(symbol);

  useEffect(() => {
    localStorage.setItem('trading_accounts_v3', JSON.stringify(accounts));
  }, [accounts]);

  useEffect(() => {
    localStorage.setItem('gemini_api_key', geminiKey);
  }, [geminiKey]);

  useEffect(() => {
    let timeoutId: NodeJS.Timeout;
    
    const fetchPricesAndEvaluate = async () => {
      const allPositions = accounts.flatMap(a => a.positions);
      const currentSymbol = symbolRef.current;
      
      const symbolsToFetch = Array.from(new Set([
        ...allPositions.map(p => p.symbol),
        currentSymbol.toUpperCase()
      ].filter(Boolean)));

      setIsFetching(true);
      const newPrices: Record<string, number> = {};
      
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);

        await Promise.all(symbolsToFetch.map(async (sym) => {
          const cleanSym = sym.replace('/', '').toUpperCase();
          try {
            const res = await fetch(`https://fapi.binance.com/fapi/v1/ticker/price?symbol=${cleanSym}`, {
              signal: controller.signal
            });
            if (!res.ok) return;
            const data = await res.json();
            if (data && data.price) {
              const price = parseFloat(data.price);
              newPrices[sym] = price;
              if (sym === currentSymbol.toUpperCase()) {
                setMarketPrice(price);
              }
            }
          } catch (e) {
            console.warn(`Failed to fetch price for ${sym}`, e);
          }
        }));

        clearTimeout(timeout);

        if (Object.keys(newPrices).length > 0) {
          setPrices(prev => ({ ...prev, ...newPrices }));
          setLastUpdated(new Date());
          if (allPositions.length > 0) {
            evaluatePositions(newPrices);
          }
          setError('');
        }
      } catch (err) {
        console.error('Error fetching prices', err);
        setError('Error sincronizando precios. Reintentando...');
      } finally {
        setIsFetching(false);
        timeoutId = setTimeout(fetchPricesAndEvaluate, 2000);
      }
    };

    fetchPricesAndEvaluate();
    return () => clearTimeout(timeoutId);
  }, []);

  const resetApp = () => {
    if (!resetConfirm) {
      setResetConfirm(true);
      setTimeout(() => setResetConfirm(false), 3000);
      return;
    }
    localStorage.clear();
    setAccounts([
      { id: 0, name: 'Principal', balance: 5000, positions: [], history: [] },
      { id: 1, name: 'Estrategia A', balance: 5000, positions: [], history: [] },
      { id: 2, name: 'Estrategia B', balance: 5000, positions: [], history: [] }
    ]);
    window.location.reload();
  };

  const evaluatePositions = (latestPrices: Record<string, number>) => {
    setAccounts(prevAccounts => prevAccounts.map(acc => {
      if (acc.positions.length === 0) return acc;

      let updatedBalance = acc.balance;
      let updatedHistory = [...acc.history];
      let hasChanges = false;
      const nextPositions: Position[] = [];

      for (const p of acc.positions) {
        const currentPrice = latestPrices[p.symbol];
        if (!currentPrice) {
          nextPositions.push(p);
          continue;
        }

        let activePos = { ...p };
        let isClosed = false;

        const closeFull = (exitPrice: number) => {
          const notional = activePos.size * exitPrice;
          const fee = notional * TAKER_FEE;
          const pnl = activePos.side === 'long' 
            ? activePos.size * (exitPrice - activePos.entry) 
            : activePos.size * (activePos.entry - exitPrice);
          
          const finalPnl = pnl - fee;
          updatedBalance += finalPnl;
          
          updatedHistory.unshift({
            ...activePos,
            status: 'closed',
            exit_price: exitPrice,
            pnl: finalPnl,
            roe: (finalPnl / activePos.initial_margin) * 100,
            closed_at: new Date().toISOString()
          });
          isClosed = true;
          hasChanges = true;
        };

        const closePartial = (percent: number, exitPrice: number) => {
          const closeSize = activePos.size * percent;
          const notional = closeSize * exitPrice;
          const fee = notional * TAKER_FEE;
          const pnl = activePos.side === 'long' 
            ? closeSize * (exitPrice - activePos.entry) 
            : closeSize * (activePos.entry - exitPrice);
          
          updatedBalance += (pnl - fee);
          activePos.size -= closeSize;
          activePos.initial_margin -= (activePos.initial_margin * percent);
          hasChanges = true;
        };

        if (activePos.side === 'long') {
          if (currentPrice <= activePos.sl) { closeFull(activePos.sl); }
          else if (currentPrice >= activePos.tp1 && !activePos.tp1_hit) { closePartial(0.4, activePos.tp1); activePos.sl = activePos.entry; activePos.tp1_hit = true; }
          else if (currentPrice >= activePos.tp2 && !activePos.tp2_hit) { closePartial(0.3, activePos.tp2); activePos.tp2_hit = true; }
          else if (currentPrice >= activePos.tp3) { closeFull(activePos.tp3); }
        } else {
          if (currentPrice >= activePos.sl) { closeFull(activePos.sl); }
          else if (currentPrice <= activePos.tp1 && !activePos.tp1_hit) { closePartial(0.4, activePos.tp1); activePos.sl = activePos.entry; activePos.tp1_hit = true; }
          else if (currentPrice <= activePos.tp2 && !activePos.tp2_hit) { closePartial(0.3, activePos.tp2); activePos.tp2_hit = true; }
          else if (currentPrice <= activePos.tp3) { closeFull(activePos.tp3); }
        }

        if (!isClosed) {
          nextPositions.push(activePos);
        }
      }

      return hasChanges ? { ...acc, balance: updatedBalance, positions: nextPositions, history: updatedHistory } : acc;
    }));
  };

  const handleBalanceEdit = () => {
    const val = parseFloat(editValue);
    if (!isNaN(val)) {
      setAccounts(prev => prev.map(acc => acc.id === activeId ? { ...acc, balance: val } : acc));
      setIsEditingBalance(false);
    }
  };

  const handleOpenPosition = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    
    const walletBalance = activeAccount.balance;
    const usedMargin = activeAccount.positions.reduce((sum, p) => sum + p.initial_margin, 0);
    const available = walletBalance - usedMargin;
    
    if (entry <= 0) return setError('Entry price must be greater than zero');
    if (leverage <= 0) return setError('Leverage must be greater than zero');
    if (percent <= 0) return setError('Please select a position size percentage');

    const margin = walletBalance * (percent / 100);
    const finalSize = (margin * leverage) / entry;
    
    if (margin > available) return setError(`Not enough available balance. Required: $${margin.toFixed(2)}, Available: $${available.toFixed(2)}`);

    const finalNotional = finalSize * entry;
    const entry_fee = finalNotional * TAKER_FEE;

    if (margin + entry_fee > available) {
      return setError(`Not enough balance to cover margin + fees ($${(margin + entry_fee).toFixed(2)})`);
    }

    const newPos: Position = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString() + Math.random().toString(36).substring(2),
      symbol: symbol.toUpperCase(),
      side,
      entry,
      sl,
      tp1,
      tp2,
      tp3,
      leverage,
      account: 'USDT',
      size: finalSize,
      initial_margin: margin,
      notional: finalNotional,
      risk_amount: Math.abs(entry - sl) * finalSize,
      tp1_hit: false,
      tp2_hit: false,
      status: 'open'
    };

    setAccounts(prev => prev.map(acc => acc.id === activeId ? { ...acc, balance: acc.balance - entry_fee, positions: [...acc.positions, newPos] } : acc));
  };

  const deleteHistoryItem = (id: string) => {
    if (deletingId === id) {
      setAccounts(prev => prev.map(acc => {
        if (acc.id === activeId) {
          return {
            ...acc,
            history: acc.history.filter(h => String(h.id) !== String(id))
          };
        }
        return acc;
      }));
      setDeletingId(null);
    } else {
      setDeletingId(id);
      // Auto-reset after 3 seconds
      setTimeout(() => {
        setDeletingId(current => current === id ? null : current);
      }, 3000);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !geminiKey) return alert('Configura tu API Key primero en los ajustes.');
    
    setIsAnalyzing(true);
    setError('');
    
    try {
      const reader = new FileReader();
      reader.onerror = () => {
        setError('Error al leer el archivo.');
        setIsAnalyzing(false);
      };
      
      reader.onload = async () => {
        try {
          const base64Data = (reader.result as string).split(',')[1];
          const genAI = new GoogleGenAI({ apiKey: geminiKey });
          
          const response = await genAI.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: {
              parts: [
                { text: "Analiza esta imagen de trading y extrae los siguientes datos: symbol (ej: BTCUSDT), side (long o short), entry (precio de entrada), sl (stop loss), tp1, tp2, tp3. Responde únicamente con el JSON." },
                { inlineData: { data: base64Data, mimeType: file.type } }
              ]
            },
            config: {
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  symbol: { type: Type.STRING },
                  side: { type: Type.STRING },
                  entry: { type: Type.NUMBER },
                  sl: { type: Type.NUMBER },
                  tp1: { type: Type.NUMBER },
                  tp2: { type: Type.NUMBER },
                  tp3: { type: Type.NUMBER },
                },
                required: ["symbol", "side", "entry", "sl"]
              }
            }
          });
          
          const text = response.text;
          if (!text) throw new Error('No se recibió respuesta de la IA.');
          
          const data = JSON.parse(text);
          if (data.symbol) setSymbol(data.symbol.toUpperCase());
          if (data.side) setSide(data.side.toLowerCase() as Side);
          if (data.entry) setEntry(data.entry);
          if (data.sl) setSl(data.sl);
          if (data.tp1) setTp1(data.tp1);
          if (data.tp2) setTp2(data.tp2);
          if (data.tp3) setTp3(data.tp3);
          
          setError('');
        } catch (err: any) {
          console.error('Gemini Error:', err);
          let msg = 'Error procesando la imagen.';
          if (err.message?.includes('API_KEY_INVALID')) msg = 'API Key inválida.';
          else if (err.message?.includes('safety')) msg = 'La imagen fue bloqueada por filtros de seguridad.';
          setError(msg);
        } finally {
          setIsAnalyzing(false);
        }
      };
      reader.readAsDataURL(file);
    } catch (err) {
      setError('Error al iniciar la lectura del archivo.');
      setIsAnalyzing(false);
    }
  };

  const calculateLiveStats = (p: Position) => {
    const markPrice = prices[p.symbol] || p.entry;
    const pnl = p.side === 'long' ? p.size * (markPrice - p.entry) : p.size * (p.entry - markPrice);
    const roe = (pnl / p.initial_margin) * 100;
    return { pnl, markPrice, roe };
  };

  const totalFloatingPnl = positions.reduce((acc, p) => acc + calculateLiveStats(p).pnl, 0);
  const usedMargin = positions.reduce((acc, p) => acc + p.initial_margin, 0);
  const walletBalance = balances.total || 0;
  const availableBalance = walletBalance - usedMargin;
  const equity = walletBalance + totalFloatingPnl;
  const totalHistoryPnl = history.reduce((acc, p) => acc + (p.pnl || 0), 0);
  const winRate = history.length > 0 ? (history.filter(p => (p.pnl || 0) > 0).length / history.length) * 100 : 0;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-4 md:p-8 font-sans">
      <header className="max-w-7xl mx-auto mb-8">
        <div className="flex justify-between items-start mb-6">
          <h1 className="text-3xl font-bold flex items-center gap-3 text-white">
            <Activity className="text-blue-500" /> Trading Engine Demo
          </h1>
          <div className="flex flex-col items-end gap-2">
            <button 
              onClick={resetApp}
              className={`text-[10px] transition-colors uppercase font-bold tracking-widest px-3 py-1 rounded border ${resetConfirm ? 'text-red-500 border-red-500 bg-red-500/10' : 'text-neutral-600 border-transparent hover:text-red-500'}`}
            >
              {resetConfirm ? 'Confirm Reset?' : 'Reset App'}
            </button>
            <button 
              onClick={() => setShowSettings(!showSettings)} 
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-all ${showSettings ? 'bg-blue-600 border-blue-600 text-white' : 'border-neutral-800 text-neutral-500 hover:text-blue-500'}`}
            >
              <Settings size={14}/>
              <span className="text-[10px] uppercase font-black">IA Config</span>
            </button>
          </div>
        </div>

        {showSettings && (
          <div className="mb-6 bg-neutral-900 p-5 rounded-2xl border border-blue-500/30 space-y-3 shadow-2xl animate-in fade-in slide-in-from-top-2 duration-200">
            <div className="flex items-center gap-2 text-blue-400">
              <BrainCircuit size={16}/>
              <span className="text-[10px] uppercase font-black tracking-widest">Configuración Gemini IA</span>
            </div>
            <p className="text-[10px] text-neutral-500 leading-tight">Necesitas una API Key para que la IA pueda analizar tus capturas de pantalla.</p>
            <input 
              type="password" 
              value={geminiKey} 
              onChange={e => setGeminiKey(e.target.value)} 
              placeholder="Pega tu API Key aquí..." 
              className="w-full bg-black border border-neutral-800 rounded-xl p-3 text-xs outline-none focus:border-blue-500 font-mono" 
            />
            <div className="flex justify-between items-center">
              <a href="https://aistudio.google.com/app/apikey" target="_blank" className="text-[10px] text-blue-500 underline font-bold">Obtener clave gratis</a>
              <button onClick={() => setShowSettings(false)} className="text-[10px] bg-neutral-800 px-3 py-1 rounded-lg font-bold">Cerrar</button>
            </div>
          </div>
        )}

        <div className="flex bg-neutral-900 rounded-xl p-1 border border-neutral-800 mb-6">
          {accounts.map(acc => (
            <button 
              key={acc.id} 
              onClick={() => setActiveId(acc.id)} 
              className={`flex-1 py-2 text-[10px] uppercase font-black transition-all rounded-lg ${activeId === acc.id ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20' : 'text-neutral-500 hover:text-neutral-300'}`}
            >
              {acc.name}
            </button>
          ))}
        </div>
        
        <div className="grid grid-cols-1 gap-4">
          <div className="bg-neutral-900 border border-neutral-800 p-8 rounded-3xl shadow-xl group relative overflow-hidden">
            <div className="absolute top-0 right-0 p-6">
              <button 
                onClick={() => { setIsEditingBalance(true); setEditValue(walletBalance.toString()); }} 
                className="flex items-center gap-2 bg-blue-600/10 hover:bg-blue-600/20 text-blue-400 px-4 py-2 rounded-xl transition-all font-bold text-xs uppercase tracking-widest border border-blue-500/20"
              >
                <Activity size={14} /> Edit Capital
              </button>
            </div>
            
            <div className="text-neutral-400 text-sm mb-2 flex items-center gap-2 uppercase tracking-widest font-black">
              <DollarSign size={16} className="text-blue-500" /> Wallet Balance (Total Capital)
            </div>

            {isEditingBalance ? (
              <div className="flex flex-col gap-4 mt-6 max-w-md">
                <div className="text-xs text-neutral-500 uppercase font-bold">Set your real CEX balance:</div>
                <div className="flex gap-3">
                  <input 
                    autoFocus 
                    type="number" 
                    value={editValue} 
                    onChange={e => setEditValue(e.target.value)} 
                    onKeyDown={e => e.key === 'Enter' && handleBalanceEdit()}
                    className="bg-neutral-950 border-2 border-blue-500 rounded-xl px-4 py-3 text-3xl font-mono w-full outline-none shadow-[0_0_20px_rgba(59,130,246,0.1)]" 
                  />
                  <button onClick={handleBalanceEdit} className="bg-blue-600 hover:bg-blue-500 px-8 rounded-xl font-bold transition-all shadow-lg shadow-blue-600/20 active:scale-95">SAVE</button>
                </div>
                <p className="text-[10px] text-neutral-500 italic">This value is the base for all percentage calculations.</p>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="text-6xl font-mono font-bold tracking-tighter text-white">
                  ${walletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                
                <div className="grid grid-cols-3 gap-8 pt-6 border-t border-neutral-800/50">
                  <div>
                    <div className="text-[10px] text-neutral-500 uppercase font-black tracking-tighter mb-1">Available</div>
                    <div className="text-xl font-mono font-bold text-neutral-200">${availableBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-neutral-500 uppercase font-black tracking-tighter mb-1">Margin</div>
                    <div className="text-xl font-mono font-bold text-neutral-400">${usedMargin.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-blue-500 uppercase font-black tracking-tighter mb-1">Equity</div>
                    <div className="text-xl font-mono font-bold text-blue-400">${equity.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden">
            <div className="p-6 border-b border-neutral-800 flex justify-between items-center">
              <div className="flex flex-col">
                <h2 className="text-xl font-semibold">Open Positions</h2>
                <div className="flex items-center gap-2 mt-1">
                  <div className={`w-2 h-2 rounded-full ${isFetching ? 'bg-blue-500 animate-pulse' : 'bg-green-500'}`} />
                  <span className="text-[10px] text-neutral-500 uppercase font-bold tracking-wider">
                    {lastUpdated ? `Live: ${lastUpdated.toLocaleTimeString()}` : 'Waiting for data...'}
                  </span>
                </div>
              </div>
              <div className={`text-lg font-mono px-3 py-1 rounded-full ${totalFloatingPnl >= 0 ? 'bg-green-500/10 text-green-400' : 'bg-red-500/10 text-red-400'}`}>
                Total PnL: ${totalFloatingPnl.toFixed(2)}
              </div>
            </div>
            
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-neutral-950/50 text-neutral-400">
                  <tr>
                    <th className="p-4 font-medium">Symbol</th>
                    <th className="p-4 font-medium">Entry</th>
                    <th className="p-4 font-medium">Mark</th>
                    <th className="p-4 font-medium">Margin</th>
                    <th className="p-4 font-medium">Size</th>
                    <th className="p-4 font-medium">PnL</th>
                    <th className="p-4 font-medium">ROE</th>
                    <th className="p-4 font-medium">Targets (SL/TPs)</th>
                    <th className="p-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800/50">
                  {positions.length === 0 ? (
                    <tr><td colSpan={8} className="p-8 text-center text-neutral-500">No open positions</td></tr>
                  ) : (
                    positions.map(p => {
                      const { pnl, markPrice, roe } = calculateLiveStats(p);
                      const isProfit = pnl >= 0;
                      return (
                        <tr key={p.id} className="hover:bg-neutral-800/20 transition-colors">
                          <td className="p-4">
                            <div className="flex items-center gap-2">
                              {p.side === 'long' ? <TrendingUp size={16} className="text-green-500"/> : <TrendingDown size={16} className="text-red-500"/>}
                              <span className="font-bold">{p.symbol}</span>
                              <span className="text-xs bg-neutral-800 px-2 py-0.5 rounded">{p.leverage}x</span>
                            </div>
                          </td>
                          <td className="p-4 font-mono">{p.entry.toFixed(2)}</td>
                          <td className="p-4 font-mono text-blue-400">{markPrice.toFixed(2)}</td>
                          <td className="p-4 font-mono text-neutral-400">${p.initial_margin.toFixed(2)}</td>
                          <td className="p-4 font-mono">{p.size.toFixed(4)}</td>
                          <td className={`p-4 font-mono ${isProfit ? 'text-green-400' : 'text-red-400'}`}>
                            ${pnl.toFixed(2)}
                          </td>
                          <td className={`p-4 font-mono ${isProfit ? 'text-green-400' : 'text-red-400'}`}>
                            {roe.toFixed(2)}%
                          </td>
                          <td className="p-4">
                            <div className="flex gap-2">
                              <div className={`px-2 py-1 rounded text-[10px] font-mono border ${Math.abs(markPrice - p.sl) / p.sl < 0.01 ? 'bg-red-500/20 border-red-500 text-red-400' : 'bg-neutral-950 border-neutral-800 text-neutral-500'}`}>
                                SL: {p.sl.toFixed(2)}
                              </div>
                              <div className={`px-2 py-1 rounded text-[10px] font-mono border ${p.tp1_hit ? 'bg-green-500/20 border-green-500 text-green-400' : 'bg-neutral-950 border-neutral-800 text-neutral-500'}`}>
                                TP1: {p.tp1.toFixed(2)}
                              </div>
                              <div className={`px-2 py-1 rounded text-[10px] font-mono border ${p.tp2_hit ? 'bg-green-500/20 border-green-500 text-green-400' : 'bg-neutral-950 border-neutral-800 text-neutral-500'}`}>
                                TP2: {p.tp2.toFixed(2)}
                              </div>
                              <div className="px-2 py-1 rounded text-[10px] font-mono border bg-neutral-950 border-neutral-800 text-neutral-500">
                                TP3: {p.tp3.toFixed(2)}
                              </div>
                            </div>
                          </td>
                          <td className="p-4 text-right">
                            <button 
                              onClick={() => {
                                const { pnl, markPrice } = calculateLiveStats(p);
                                const notional = p.size * markPrice;
                                const fee = notional * TAKER_FEE;
                                const finalPnl = pnl - fee;
                                const roe = (finalPnl / p.initial_margin) * 100;

                                // Devolvemos margen + PnL
                                setAccounts(prev => prev.map(acc => acc.id === activeId ? {
                                  ...acc,
                                  balance: acc.balance + p.initial_margin + finalPnl,
                                  history: [{
                                    ...p,
                                    status: 'closed',
                                    exit_price: markPrice,
                                    pnl: finalPnl,
                                    roe: roe,
                                    closed_at: new Date().toISOString()
                                  }, ...acc.history],
                                  positions: acc.positions.filter(pos => pos.id !== p.id)
                                } : acc));
                              }}
                              className="text-[10px] bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white px-2 py-1 rounded transition-all uppercase font-bold"
                            >
                              Close
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* History Section */}
          <div className="bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden">
            <div className="p-6 border-b border-neutral-800 flex justify-between items-center">
              <div className="flex flex-col">
                <h2 className="text-xl font-semibold">Trade History</h2>
                <div className="flex gap-4 mt-1">
                  <span className="text-[10px] text-neutral-500 uppercase font-bold tracking-wider">
                    Win Rate: <span className="text-green-400">{winRate.toFixed(1)}%</span>
                  </span>
                  <span className="text-[10px] text-neutral-500 uppercase font-bold tracking-wider">
                    Total Realized: <span className={totalHistoryPnl >= 0 ? 'text-green-400' : 'text-red-400'}>${totalHistoryPnl.toFixed(2)}</span>
                  </span>
                </div>
              </div>
              <button 
                onClick={() => setShowHistory(!showHistory)}
                className="text-xs text-blue-400 hover:text-blue-300 font-bold uppercase tracking-widest"
              >
                {showHistory ? 'Hide' : 'Show'}
              </button>
            </div>
            
            {showHistory && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[600px]">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-widest text-neutral-500 border-b border-neutral-800">
                      <th className="p-4 font-medium w-10"></th>
                      <th className="p-4 font-medium">Symbol</th>
                      <th className="p-4 font-medium">Entry/Exit</th>
                      <th className="p-4 font-medium text-right">PnL/ROI</th>
                      <th className="p-4 font-medium text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/50">
                    {history.length === 0 ? (
                      <tr><td colSpan={5} className="p-8 text-center text-neutral-500">No history available</td></tr>
                    ) : (
                      history.map(h => (
                        <tr key={h.id} className="text-sm group hover:bg-neutral-800/30 transition-colors">
                          <td className="p-4">
                            <button 
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteHistoryItem(h.id);
                              }}
                              className={`w-10 h-10 flex items-center justify-center rounded-full transition-all active:scale-90 ${deletingId === h.id ? 'bg-red-600 text-white animate-pulse' : 'text-red-500 hover:bg-red-500/10'}`}
                              title={deletingId === h.id ? "Confirmar eliminación" : "Eliminar"}
                            >
                              {deletingId === h.id ? <AlertCircle size={18} /> : <Trash2 size={18} />}
                            </button>
                          </td>
                          <td className="p-4">
                            <div className="flex items-center gap-2">
                              <span className={`w-1.5 h-1.5 rounded-full ${h.side === 'long' ? 'bg-green-500' : 'bg-red-500'}`} />
                              <span className="font-bold">{h.symbol}</span>
                            </div>
                          </td>
                          <td className="p-4 font-mono text-xs">
                            <div>In: {h.entry.toFixed(2)}</div>
                            <div className="text-neutral-500 text-[10px]">Out: {h.exit_price?.toFixed(2)}</div>
                          </td>
                          <td className="p-4 text-right">
                            <div className={`font-mono font-bold ${(h.pnl || 0) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                              ${(h.pnl || 0).toFixed(2)}
                            </div>
                            <div className={`font-mono text-[10px] ${(h.roe || 0) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                              {(h.roe || 0).toFixed(2)}%
                            </div>
                          </td>
                          <td className="p-4 text-right text-neutral-500 text-[10px]">
                            {h.closed_at ? new Date(h.closed_at).toLocaleDateString() : '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-6 h-fit">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-xl font-semibold">New Signal</h2>
            <label className={`flex items-center gap-2 px-3 py-2 rounded-xl border border-blue-500/30 text-blue-400 text-[10px] font-black uppercase cursor-pointer hover:bg-blue-500/10 transition-all ${isAnalyzing ? 'opacity-50 animate-pulse' : ''}`}>
              <Camera size={14}/> {isAnalyzing ? 'Analyzing...' : 'Load Image'}
              <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" disabled={isAnalyzing}/>
            </label>
          </div>
          {error && (
            <div className="mb-4 p-3 bg-red-500/10 border border-red-500/20 text-red-400 rounded-lg flex items-center gap-2 text-sm">
              <AlertCircle size={16} /> {error}
            </div>
          )}
          <form onSubmit={handleOpenPosition} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Symbol</label>
                <input type="text" value={symbol} onChange={e => setSymbol(e.target.value)} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-2.5 text-sm focus:ring-1 focus:ring-blue-500 outline-none uppercase" required />
              </div>
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Side</label>
                <select value={side} onChange={e => setSide(e.target.value as Side)} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-2.5 text-sm focus:ring-1 focus:ring-blue-500 outline-none">
                  <option value="long">Long</option>
                  <option value="short">Short</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Entry Price</label>
                <div className="relative">
                  <input type="number" step="any" value={entry || ''} onChange={e => setEntry(parseFloat(e.target.value))} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-2.5 text-sm focus:ring-1 focus:ring-blue-500 outline-none pr-12" required />
                  <button 
                    type="button"
                    onClick={() => marketPrice && setEntry(marketPrice)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] bg-blue-500/20 text-blue-400 px-1.5 py-0.5 rounded font-bold hover:bg-blue-500 hover:text-white transition-colors"
                  >
                    MKT
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Stop Loss</label>
                <input type="number" step="any" value={sl || ''} onChange={e => setSl(parseFloat(e.target.value))} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-2.5 text-sm focus:ring-1 focus:ring-blue-500 outline-none" required />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-neutral-400 mb-1">TP 1 (40%)</label>
                <input type="number" step="any" value={tp1 || ''} onChange={e => setTp1(parseFloat(e.target.value))} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-2.5 text-sm focus:ring-1 focus:ring-blue-500 outline-none" required />
              </div>
              <div>
                <label className="block text-xs text-neutral-400 mb-1">TP 2 (30%)</label>
                <input type="number" step="any" value={tp2 || ''} onChange={e => setTp2(parseFloat(e.target.value))} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-2.5 text-sm focus:ring-1 focus:ring-blue-500 outline-none" required />
              </div>
              <div>
                <label className="block text-xs text-neutral-400 mb-1">TP 3 (30%)</label>
                <input type="number" step="any" value={tp3 || ''} onChange={e => setTp3(parseFloat(e.target.value))} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-2.5 text-sm focus:ring-1 focus:ring-blue-500 outline-none" required />
              </div>
            </div>

            <div className="grid grid-cols-1">
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Leverage</label>
                <input type="number" min="1" max="125" value={leverage} onChange={e => setLeverage(parseInt(e.target.value))} className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-2.5 text-sm focus:ring-1 focus:ring-blue-500 outline-none" required />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <label className="block text-xs text-neutral-400 font-bold uppercase tracking-wider">Position Size (%)</label>
                <span className="text-sm font-mono text-blue-400 font-bold bg-blue-500/10 px-2 py-0.5 rounded">{percent}%</span>
              </div>
              <input 
                type="range" 
                min="1" 
                max="100" 
                value={percent} 
                onChange={e => setPercent(parseInt(e.target.value))} 
                className="w-full h-2 bg-neutral-800 rounded-lg appearance-none cursor-pointer accent-blue-600"
              />
              <div className="flex justify-between px-1">
                {[0, 25, 50, 75, 100].map(p => (
                  <button key={p} type="button" onClick={() => setPercent(p)} className="text-[10px] text-neutral-500 hover:text-blue-400 transition-colors font-bold">
                    {p}%
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t border-neutral-800">
              <div className="bg-neutral-950 rounded-xl p-4 space-y-3 border border-blue-500/20">
                <div className="text-[10px] text-blue-400 uppercase font-bold tracking-widest mb-1">Position Preview</div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <div className="text-[10px] text-neutral-500 uppercase">Margin (Cost)</div>
                    <div className="text-sm font-mono font-bold">
                      ${(walletBalance * (percent / 100)).toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-neutral-500 uppercase">Size ({symbol.split('USDT')[0] || 'BTC'})</div>
                    <div className="text-sm font-mono font-bold text-blue-400">
                      {entry > 0 
                        ? (walletBalance * (percent / 100) * leverage / entry).toFixed(4) 
                        : '0.0000'}
                    </div>
                  </div>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-neutral-900">
                  <span className="text-[10px] text-neutral-500 uppercase">Market Price</span>
                  <span className="text-xs font-mono text-green-400">
                    {marketPrice ? `$${marketPrice.toFixed(2)}` : 'Fetching...'}
                  </span>
                </div>
              </div>
              
              <button type="submit" className="w-full bg-blue-600 hover:bg-blue-500 text-white font-semibold py-4 rounded-xl transition-all shadow-lg shadow-blue-600/10 mt-4 active:scale-[0.98]">
                Open {side.toUpperCase()} Position
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}


