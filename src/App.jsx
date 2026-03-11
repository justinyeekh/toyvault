import React, { useState, useEffect, useRef } from 'react';
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, doc, onSnapshot, query, deleteDoc, addDoc, serverTimestamp } from 'firebase/firestore';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { Plus, Search, Package, Car, Watch, Trash2, Camera, X, TrendingUp, Filter, Loader2, Sparkles, Zap, AlertCircle, Image as ImageIcon, Copy, User as UserIcon, ArrowUpRight, Info, Calendar, Globe } from 'lucide-react';

// ==========================================
// CONFIGURATION - Environment vs Standalone
// ==========================================
const isPreview = typeof __firebase_config !== 'undefined';

const firebaseConfig = isPreview
    ? JSON.parse(__firebase_config)
    : {
        apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
        authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
        projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
        storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
        messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
        appId: import.meta.env.VITE_FIREBASE_APP_ID
    };

// MANDATORY: The execution environment provides the key if set to ""
const apiKey = isPreview ? "" : import.meta.env.VITE_GEMINI_API_KEY;
const APP_ID = typeof __app_id !== 'undefined' ? __app_id : "toyvault-personal-v1";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

export default function App() {
    const [user, setUser] = useState(null);
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isScanning, setIsScanning] = useState(false);
    const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);
    const [capturedImages, setCapturedImages] = useState([]);
    const [newItem, setNewItem] = useState({ name: '', category: 'Diecast', condition: 'New in Box', notes: '', pricePaid: '', marketValue: '', thumbnail: '' });
    const [isAddModalOpen, setIsAddModalOpen] = useState(false);
    const [selectedItem, setSelectedItem] = useState(null);
    const [sortBy, setSortBy] = useState('newest');
    const [searchQuery, setSearchQuery] = useState('');

    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const streamRef = useRef(null);

    // 1. Auth Logic 
    useEffect(() => {
        const initAuth = async () => {
            try {
                if (isPreview && typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
                    await signInWithCustomToken(auth, __initial_auth_token);
                } else {
                    await signInAnonymously(auth);
                }
            } catch (err) {
                console.error("Auth error:", err);
            }
        };
        initAuth();
        const unsubscribeAuth = onAuthStateChanged(auth, (u) => setUser(u));
        return () => unsubscribeAuth();
    }, []);

    // 2. Firestore Sync 
    useEffect(() => {
        if (!user) return;
        const q = query(collection(db, 'artifacts', APP_ID, 'users', user.uid, 'collection'));
        const unsubscribe = onSnapshot(q, (s) => {
            setItems(s.docs.map(d => ({ id: d.id, ...d.data() })));
            setLoading(false);
        }, (err) => {
            console.error("Firestore error:", err);
            setLoading(false);
        });
        return () => unsubscribe();
    }, [user]);

    // 3. Camera Logic
    useEffect(() => {
        if (isScanning && videoRef.current) {
            const constraints = { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } };
            navigator.mediaDevices.getUserMedia(constraints)
                .then(s => {
                    streamRef.current = s;
                    videoRef.current.srcObject = s;
                    videoRef.current.play();
                })
                .catch(e => console.error("Camera error:", e));
        }
        return () => streamRef.current?.getTracks().forEach(t => t.stop());
    }, [isScanning]);

    const captureFrame = () => {
        if (!videoRef.current || !canvasRef.current) return;
        const ctx = canvasRef.current.getContext('2d');
        canvasRef.current.width = videoRef.current.videoWidth;
        canvasRef.current.height = videoRef.current.videoHeight;
        ctx.drawImage(videoRef.current, 0, 0);
        const b64 = canvasRef.current.toDataURL('image/jpeg', 0.8).split(',')[1];
        if (capturedImages.length < 3) setCapturedImages([...capturedImages, b64]);
    };

    // 4. Stable AI Analysis with Grounding
    const analyzeWithAi = async () => {
        if (capturedImages.length === 0) return;
        setIsAiAnalyzing(true);

        const imageParts = capturedImages.map(img => ({
            inlineData: { mimeType: "image/jpeg", data: img }
        }));

        const systemPrompt = "You are an expert Malaysian toy and collectible appraiser. Use Google Search to check real-time market data on Carousell MY and Shopee MY.";

        const userQuery = `Analyze these ${capturedImages.length} photos of a collectible.
    1. Identify exact model name, brand, and series.
    2. Estimate current Market Value in MYR (Malaysian Ringgit).
    3. Provide a brief 1-sentence market summary.`;

        try {
            const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: userQuery }, ...imageParts] }],
                    systemInstruction: { parts: [{ text: systemPrompt }] },
                    tools: [{ google_search: {} }],
                    generationConfig: {
                        responseMimeType: "application/json",
                        responseSchema: {
                            type: "OBJECT",
                            properties: {
                                name: { type: "STRING" },
                                category: { type: "STRING" },
                                marketValueMYR: { type: "NUMBER" },
                                summary: { type: "STRING" }
                            },
                            required: ["name", "category", "marketValueMYR", "summary"]
                        }
                    }
                })
            });

            if (!resp.ok) throw new Error(`API returned ${resp.status}`);

            const result = await resp.json();
            const rawText = result.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!rawText) throw new Error("No analysis received");

            const ai = JSON.parse(rawText);
            setNewItem({
                ...newItem,
                name: ai.name,
                category: ai.category || 'Diecast',
                notes: ai.summary,
                marketValue: ai.marketValueMYR,
                thumbnail: capturedImages[0]
            });
            setIsScanning(false);
            setCapturedImages([]);
        } catch (e) {
            console.error("AI Error:", e);
            alert("AI Scan failed. Ensure you have a stable internet connection and try again.");
        } finally {
            setIsAiAnalyzing(false);
        }
    };

    const save = async (e) => {
        e.preventDefault();
        if (!user || !newItem.name) return;
        try {
            await addDoc(collection(db, 'artifacts', APP_ID, 'users', user.uid, 'collection'), {
                ...newItem,
                timestamp: serverTimestamp(),
                pricePaid: Number(newItem.pricePaid) || 0,
                marketValue: Number(newItem.marketValue) || 0
            });
            setIsAddModalOpen(false);
            setNewItem({ name: '', category: 'Diecast', condition: 'New in Box', notes: '', pricePaid: '', marketValue: '', thumbnail: '' });
        } catch (err) { console.error("Save error:", err); }
    };

    const deleteItem = async (id) => {
        if (!user) return;
        await deleteDoc(doc(db, 'artifacts', APP_ID, 'users', user.uid, 'collection', id));
    };

    const totalCost = items.reduce((a, c) => a + (Number(c.pricePaid) || 0), 0);
    const totalVal = items.reduce((a, c) => a + (Number(c.marketValue) || 0), 0);

    const filteredItems = items
        .filter(i => i.name.toLowerCase().includes(searchQuery.toLowerCase()))
        .sort((a, b) => {
            if (sortBy === 'value') return (b.marketValue || 0) - (a.marketValue || 0);
            return b.timestamp?.seconds - a.timestamp?.seconds;
        });

    if (loading && !user) return <div className="h-screen flex items-center justify-center bg-slate-50"><Loader2 className="animate-spin text-blue-600" /></div>;

    return (
        <div className="min-h-screen bg-[#F1F5F9] pb-24 font-sans">
            <header className="bg-white p-4 sticky top-0 z-50 border-b flex justify-between items-center shadow-sm">
                <h1 className="text-xl font-black tracking-tight text-slate-900">ToyVault</h1>
                <button onClick={() => setIsAddModalOpen(true)} className="p-3 bg-blue-600 text-white rounded-2xl shadow-lg active:scale-95 transition">
                    <Plus size={24} />
                </button>
            </header>

            <main className="p-4 max-w-4xl mx-auto">
                <div className="grid grid-cols-2 gap-4 mb-6">
                    <div className="bg-slate-900 p-5 rounded-3xl text-white shadow-xl">
                        <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest">Invested</p>
                        <p className="text-2xl font-black mt-1">RM {totalCost.toLocaleString()}</p>
                    </div>
                    <div className="bg-white p-5 rounded-3xl border shadow-sm">
                        <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest">Market Value</p>
                        <p className="text-2xl font-black text-blue-600 mt-1">RM {totalVal.toLocaleString()}</p>
                    </div>
                </div>

                <div className="relative mb-6">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-300" size={18} />
                    <input
                        type="text" placeholder="Search your collection..." value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-11 pr-4 py-4 bg-white rounded-2xl border-none shadow-sm focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredItems.map(item => (
                        <div key={item.id} onClick={() => setSelectedItem(item)} className="bg-white p-4 rounded-[32px] border shadow-sm flex gap-4 active:scale-[0.98] transition cursor-pointer">
                            <div className="w-20 h-20 bg-slate-100 rounded-2xl overflow-hidden shrink-0 flex items-center justify-center">
                                {item.thumbnail ? <img src={`data:image/jpeg;base64,${item.thumbnail}`} className="w-full h-full object-cover" /> : <Car size={32} className="text-slate-300" />}
                            </div>
                            <div className="flex-1 min-w-0 flex flex-col justify-center">
                                <h3 className="font-bold text-slate-900 truncate leading-tight">{item.name}</h3>
                                <div className="flex justify-between items-end mt-2">
                                    <p className="text-lg font-black text-slate-900 leading-none">RM {item.marketValue}</p>
                                    {item.marketValue > item.pricePaid && <span className="text-[10px] font-black text-green-600 bg-green-50 px-2 py-0.5 rounded uppercase tracking-tighter">Profit</span>}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            </main>

            {isAddModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-md" onClick={() => setIsAddModalOpen(false)} />
                    <div className="relative bg-white w-full sm:max-w-md rounded-t-[40px] sm:rounded-[40px] shadow-2xl overflow-hidden">
                        <div className="px-8 py-10 overflow-y-auto max-h-[85vh]">
                            {!isScanning ? (
                                <>
                                    <div className="flex justify-between items-center mb-8">
                                        <h2 className="text-2xl font-black tracking-tight">Add to Vault</h2>
                                        <button onClick={() => setIsAddModalOpen(false)} className="p-2 bg-slate-100 rounded-full text-slate-400"><X size={20} /></button>
                                    </div>
                                    <button onClick={() => setIsScanning(true)} className="w-full mb-8 py-5 bg-gradient-to-br from-blue-600 to-blue-800 text-white rounded-3xl font-black flex items-center justify-center gap-3 shadow-xl shadow-blue-200 active:scale-95 transition">
                                        <Zap size={22} fill="currentColor" /> AI Valuation Scan
                                    </button>
                                    <form onSubmit={save} className="space-y-6">
                                        <input required type="text" placeholder="Model Name" value={newItem.name} onChange={e => setNewItem({ ...newItem, name: e.target.value })} className="w-full px-5 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none font-bold" />
                                        <div className="grid grid-cols-2 gap-4">
                                            <input required type="number" step="0.01" placeholder="RM Paid" value={newItem.pricePaid} onChange={e => setNewItem({ ...newItem, pricePaid: e.target.value })} className="w-full px-5 py-4 bg-slate-50 border border-slate-100 rounded-2xl font-bold" />
                                            <input required type="number" step="0.01" placeholder="Est. Value" value={newItem.marketValue} onChange={e => setNewItem({ ...newItem, marketValue: e.target.value })} className="w-full px-5 py-4 bg-slate-50 border border-slate-100 rounded-2xl font-bold text-blue-600" />
                                        </div>
                                        <button type="submit" className="w-full py-5 bg-slate-900 text-white rounded-3xl font-black active:scale-95 transition">Confirm Entry</button>
                                    </form>
                                </>
                            ) : (
                                <div className="space-y-6">
                                    <div className="relative aspect-[4/3] bg-black rounded-3xl overflow-hidden">
                                        <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                                        {isAiAnalyzing && (
                                            <div className="absolute inset-0 bg-black/60 backdrop-blur-md flex flex-col items-center justify-center text-white text-center px-6">
                                                <Loader2 className="animate-spin mb-4" size={40} />
                                                <div className="flex items-center gap-2 mb-1">
                                                    <Globe size={16} className="text-blue-400 animate-pulse" />
                                                    <p className="font-black text-lg">Checking Carousell & Shopee MY...</p>
                                                </div>
                                                <p className="text-xs text-slate-400">Fetching live market data</p>
                                            </div>
                                        )}
                                    </div>
                                    <div className="grid grid-cols-3 gap-3">
                                        {[0, 1, 2].map(i => (
                                            <div key={i} className="aspect-square bg-slate-50 rounded-2xl border-2 border-dashed border-slate-200 relative overflow-hidden flex items-center justify-center">
                                                {capturedImages[i] ? <img src={`data:image/jpeg;base64,${capturedImages[i]}`} className="w-full h-full object-cover" /> : <ImageIcon className="text-slate-200" size={24} />}
                                            </div>
                                        ))}
                                    </div>
                                    <div className="flex gap-4">
                                        <button disabled={capturedImages.length >= 3 || isAiAnalyzing} onClick={captureFrame} className="flex-1 py-4 bg-white border-2 border-slate-200 rounded-3xl font-black active:bg-slate-50 transition"><Camera size={20} className="mx-auto" /></button>
                                        <button disabled={capturedImages.length === 0 || isAiAnalyzing} onClick={analyzeWithAi} className="flex-1 py-4 bg-blue-600 text-white rounded-3xl font-black shadow-lg active:scale-95 transition flex items-center justify-center gap-2">
                                            {isAiAnalyzing ? <Loader2 className="animate-spin" size={20} /> : <Sparkles size={20} />} Analyze
                                        </button>
                                    </div>
                                    <button onClick={() => { setIsScanning(false); setCapturedImages([]); }} className="w-full text-slate-400 font-bold text-sm">Cancel Scan</button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {selectedItem && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-slate-900/80 backdrop-blur-md" onClick={() => setSelectedItem(null)} />
                    <div className="relative bg-white w-full max-w-lg rounded-[48px] overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200">
                        <div className="aspect-video bg-slate-100 relative">
                            {selectedItem.thumbnail && <img src={`data:image/jpeg;base64,${selectedItem.thumbnail}`} className="w-full h-full object-cover" />}
                            <button onClick={() => setSelectedItem(null)} className="absolute top-6 right-6 p-2 bg-black/20 backdrop-blur-md text-white rounded-full"><X size={20} /></button>
                        </div>
                        <div className="p-8">
                            <div className="flex justify-between items-start mb-6">
                                <div>
                                    <h2 className="text-2xl font-black text-slate-900 leading-tight mb-1">{selectedItem.name}</h2>
                                    <span className="text-xs font-black text-blue-600 bg-blue-50 px-2 py-1 rounded-lg uppercase">{selectedItem.category}</span>
                                </div>
                                <button onClick={() => { deleteItem(selectedItem.id); setSelectedItem(null); }} className="p-3 text-red-400 bg-red-50 rounded-2xl hover:text-red-600 transition"><Trash2 size={20} /></button>
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="bg-slate-50 p-4 rounded-3xl"><p className="text-[10px] font-black text-slate-400 uppercase mb-1">Paid</p><p className="text-xl font-black">RM {selectedItem.pricePaid?.toLocaleString()}</p></div>
                                <div className="bg-blue-50 p-4 rounded-3xl border border-blue-100"><p className="text-[10px] font-black text-blue-400 uppercase mb-1">Market Value</p><p className="text-xl font-black text-blue-600">RM {selectedItem.marketValue?.toLocaleString()}</p></div>
                            </div>
                            {selectedItem.notes && (
                                <div className="flex items-start gap-3 mt-6 p-4 bg-slate-50 rounded-2xl">
                                    <Info size={18} className="text-slate-400 shrink-0 mt-1" />
                                    <p className="text-sm text-slate-600 leading-relaxed font-medium">{selectedItem.notes}</p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            <nav className="fixed bottom-0 left-0 right-0 bg-white/80 backdrop-blur-md border-t px-10 py-6 flex justify-around items-center z-40 sm:hidden">
                <Package className="text-blue-600" size={24} />
                <div className="w-12 h-1 bg-slate-200 rounded-full" />
                <UserIcon className="text-slate-300" size={24} />
            </nav>

            <canvas ref={canvasRef} className="hidden" />
        </div>
    );
}
