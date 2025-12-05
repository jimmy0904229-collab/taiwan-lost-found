import React, { useState, useEffect, useMemo, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMapEvents, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Search, Map as MapIcon, List, Plus, MapPin, X, Building2, AlertCircle, Calendar, Camera, Loader2, Info, CheckCircle2, AlertTriangle } from 'lucide-react';
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, addDoc, onSnapshot, query, serverTimestamp } from 'firebase/firestore';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth';

// --- 您的真實 Firebase 設定 ---
const firebaseConfig = {
  apiKey: "AIzaSyCQL8NPjJK48YEt_MOCx-RN2i072vVRrDc",
  authDomain: "taiwan-lost-found.firebaseapp.com",
  projectId: "taiwan-lost-found",
  storageBucket: "taiwan-lost-found.firebasestorage.app",
  messagingSenderId: "995153710280",
  appId: "1:995153710280:web:8693ffc563fc8c1000a9fd",
  measurementId: "G-ME3KHSXBGW"
};

// --- 初始化檢查 ---
let app, auth, db;
let isConfigured = false;
try {
  if (firebaseConfig.apiKey && firebaseConfig.apiKey.length > 10) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    isConfigured = true;
  }
} catch (e) {
  console.error("Firebase 初始化失敗:", e);
}

// --- Leaflet 圖標設定 (全域) ---
import icon from 'leaflet/dist/images/marker-icon.png';
import iconShadow from 'leaflet/dist/images/marker-shadow.png';
let DefaultIcon = L.icon({
    iconUrl: icon,
    shadowUrl: iconShadow,
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34]
});
L.Marker.prototype.options.icon = DefaultIcon;

const createIcon = (color) => new L.DivIcon({
  className: 'custom-icon',
  html: `<div style="background-color: ${color}; width: 28px; height: 28px; border-radius: 50%; border: 3px solid white; box-shadow: 0 3px 6px rgba(0,0,0,0.4);"></div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
  popupAnchor: [0, -14]
});
const spotIcon = createIcon('#ef4444');
const policeIcon = createIcon('#3b82f6');

// --- 地圖控制組件 ---
function MapController({ center, isModal }) {
  const map = useMap();
  
  useEffect(() => {
    if (isModal) {
      setTimeout(() => { map.invalidateSize(); }, 200);
    }
  }, [isModal, map]);

  useEffect(() => { 
    if (center) map.flyTo(center, 15, { duration: 1.5 }); 
  }, [center, map]);
  
  return null;
}

// --- 地圖選點組件 ---
function LocationMarker({ setLocation, isSelecting }) {
  useMapEvents({ 
    click(e) { 
      if (isSelecting) setLocation(e.latlng); 
    } 
  });
  return null;
}

// --- 錯誤提示組件 ---
function SetupGuide() {
  return (
    <div className="h-screen w-full flex items-center justify-center bg-gray-50 p-4">
      <div className="max-w-2xl w-full bg-white rounded-2xl shadow-xl p-8 border border-gray-200">
        <div className="flex items-center gap-3 text-red-600 mb-6">
          <AlertCircle className="w-10 h-10" />
          <h1 className="text-2xl font-bold">資料庫連線錯誤</h1>
        </div>
        <p className="text-gray-600 mb-6 text-lg">請檢查 Firebase 設定。</p>
      </div>
    </div>
  );
}

// --- 主程式開始 ---
export default function App() {
  if (!isConfigured) return <SetupGuide />;

  const [user, setUser] = useState(null);
  const [authError, setAuthError] = useState('');
  const [items, setItems] = useState([]);
  const [view, setView] = useState('map');
  const [searchQuery, setSearchQuery] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [mapCenter, setMapCenter] = useState([25.0330, 121.5654]);
  const [selectedLocation, setSelectedLocation] = useState(null);
  
  // 地址搜尋狀態
  const [addressSearchQuery, setAddressSearchQuery] = useState('');
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  
  // 警局搜尋狀態
  const [policeQuery, setPoliceQuery] = useState('');
  const [policeSearchResults, setPoliceSearchResults] = useState([]);
  const [isSearchingPolice, setIsSearchingPolice] = useState(false);
  const [showPoliceSuggestions, setShowPoliceSuggestions] = useState(false);

  const [formData, setFormData] = useState({
    title: '',
    description: '',
    status: 'spot',
    policeStation: '',
    locationName: '',
    category: '其他',
    image: null
  });

  // 1. 認證
  useEffect(() => {
    signInAnonymously(auth).catch((err) => {
      console.error("登入失敗:", err);
      if (err.code === 'auth/operation-not-allowed') {
        setAuthError("請至 Firebase Console > Authentication 開啟「匿名登入 (Anonymous)」權限");
      } else {
        setAuthError(`連線失敗: ${err.message}`);
      }
    });
    return onAuthStateChanged(auth, setUser);
  }, []);

  // 2. 監聽數據
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'items'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const loadedItems = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      loadedItems.sort((a, b) => new Date(b.date) - new Date(a.date));
      setItems(loadedItems);
    }, (error) => {
      console.error("讀取失敗:", error);
      if(error.code === 'permission-denied') {
         alert("權限不足：請至 Firebase Console > Firestore Database > Rules 將讀寫規則設為 true (測試模式)");
      }
    });
    return () => unsubscribe();
  }, [user]);

  // 3. 真實警局搜尋 (放在組件內)
  const searchRealPolice = async (keyword) => {
    if (!keyword || keyword.length < 2) return;
    setIsSearchingPolice(true);
    try {
      // 修正：自動在關鍵字後加上 " 警察"，並限制類別
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(keyword + " 警察")}&countrycodes=tw&limit=10`);
      const data = await res.json();
      
      // 過濾結果：確保名稱中真的含有 "警" 或 "派出所"
      const results = data
        .map(item => item.display_name.split(',')[0])
        .filter(name => name.includes("警") || name.includes("派出所")); 

      setPoliceSearchResults([...new Set(results)]);
      setShowPoliceSuggestions(true);
    } catch (e) {
      console.error("警局搜尋失敗", e);
    } finally {
      setIsSearchingPolice(false);
    }
  };

  // 當使用者輸入警局關鍵字時，延遲搜尋
  useEffect(() => {
    const timer = setTimeout(() => {
      if (formData.status === 'police' && policeQuery) {
        searchRealPolice(policeQuery);
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [policeQuery, formData.status]);


  const filteredItems = useMemo(() => {
    return items.filter(item => 
      item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.locationName.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [items, searchQuery]);

  // 地址轉座標
  const executeAddressSearch = async (queryAddress) => {
    if (!queryAddress) return null;
    setIsSearchingAddress(true);
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(queryAddress)}&countrycodes=tw&limit=1`);
      const data = await res.json();
      if (data[0]) {
        return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsSearchingAddress(false);
    }
    return null;
  };

  // 手動點擊搜尋按鈕
  const handleManualSearch = async () => {
    const loc = await executeAddressSearch(addressSearchQuery);
    if (loc) {
      setMapCenter([loc.lat, loc.lng]);
      setSelectedLocation(loc);
      setFormData(p => ({ ...p, locationName: addressSearchQuery }));
    } else {
      alert("找不到此地址");
    }
  };

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (file && file.size < 800 * 1024) {
      const reader = new FileReader();
      reader.onloadend = () => setFormData(p => ({ ...p, image: reader.result }));
      reader.readAsDataURL(file);
    } else {
      alert("圖片太大 (請小於 800KB)");
    }
  };

  const handleAddItem = async () => {
    if (authError) return alert(`❌ ${authError}`);
    if (!user) return alert("資料庫連線中，請稍候...");
    
    // --- 智慧儲存邏輯 ---
    let finalLocation = selectedLocation;

    if (!finalLocation && addressSearchQuery) {
        setIsSubmitting(true);
        finalLocation = await executeAddressSearch(addressSearchQuery);
        if (finalLocation) {
            setSelectedLocation(finalLocation);
        }
    }

    if (!finalLocation) {
        setIsSubmitting(false);
        return alert("⚠️ 無法儲存：請在「地圖上點擊」位置，或是輸入地址後按下「搜尋」確認地點。");
    }

    setIsSubmitting(true);
    try {
      const newItem = {
        ...formData,
        lat: finalLocation.lat,
        lng: finalLocation.lng,
        policeStation: formData.status === 'police' ? policeQuery : '',
        date: new Date().toISOString().split('T')[0],
        createdAt: serverTimestamp(),
        userId: user.uid
      };
      await addDoc(collection(db, 'items'), newItem);
      
      setShowModal(false);
      setFormData({ title: '', description: '', status: 'spot', policeStation: '', locationName: '', category: '其他', image: null });
      setSelectedLocation(null);
      setAddressSearchQuery('');
      setPoliceQuery('');
      setView('map');
      setMapCenter([newItem.lat, newItem.lng]);
    } catch (e) {
      console.error(e);
      alert("發布失敗: " + e.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="h-screen w-full flex flex-col bg-gray-50 text-gray-900 font-sans">
      <header className="bg-white shadow-sm z-20 px-4 py-3 sticky top-0">
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row gap-3 sm:justify-between sm:items-center">
          <h1 className="text-xl font-bold text-teal-700 flex items-center gap-2">
            <MapPin className="w-6 h-6" /> 台灣失物招領
            {user ? (
               <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" title="已連線"></span>
            ) : authError ? (
               <AlertTriangle className="w-5 h-5 text-red-500" title={authError} />
            ) : (
               <Loader2 className="w-4 h-4 animate-spin text-yellow-500" title="連線中..." />
            )}
          </h1>
          <div className="flex gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
              <input type="text" placeholder="搜尋物品..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="w-full pl-9 pr-4 py-2 bg-gray-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
            </div>
            <button onClick={() => setView('map')} className={`p-2 rounded ${view === 'map' ? 'bg-teal-50 text-teal-700' : 'bg-gray-100'}`}><MapIcon className="w-5 h-5"/></button>
            <button onClick={() => setView('list')} className={`p-2 rounded ${view === 'list' ? 'bg-teal-50 text-teal-700' : 'bg-gray-100'}`}><List className="w-5 h-5"/></button>
            <button onClick={() => setShowModal(true)} className="bg-teal-600 text-white px-4 py-2 rounded-lg text-sm font-bold shadow flex items-center gap-1"><Plus className="w-4 h-4"/> <span className="hidden sm:inline">新增</span></button>
          </div>
        </div>
        
        {authError && (
          <div className="max-w-4xl mx-auto mt-2 bg-red-50 border border-red-200 text-red-700 px-4 py-2 rounded-lg text-xs sm:text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            {authError}
          </div>
        )}
      </header>

      <main className="flex-1 relative overflow-hidden">
        {view === 'map' ? (
          <div className="h-full w-full relative z-10">
            <MapContainer center={mapCenter} zoom={15} style={{ height: '100%', width: '100%' }}>
              <TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
              <MapController center={mapCenter} isModal={false} />
              {filteredItems.map(item => (
                <Marker key={item.id} position={[item.lat, item.lng]} icon={item.status === 'police' ? policeIcon : spotIcon}>
                  <Popup className="custom-popup" minWidth={240}>
                    <div className="p-1">
                      {item.image && <img src={item.image} className="w-full h-32 object-cover rounded-lg mb-2 bg-gray-100" />}
                      <div className={`text-xs font-bold px-2 py-0.5 rounded-full inline-block mb-1 text-white ${item.status === 'police' ? 'bg-blue-500' : 'bg-red-500'}`}>{item.status === 'police' ? '已交警局' : '在原地'}</div>
                      <h3 className="font-bold text-base">{item.title}</h3>
                      <p className="text-xs text-gray-500 mb-1">{item.locationName}</p>
                      <p className="text-xs bg-gray-50 p-2 rounded text-gray-700">{item.description}</p>
                      {item.status === 'police' && <div className="mt-1 text-xs text-blue-600 font-bold flex gap-1"><Building2 className="w-3 h-3"/>{item.policeStation}</div>}
                      <div className="text-xs text-gray-300 text-right mt-1">{item.date}</div>
                    </div>
                  </Popup>
                </Marker>
              ))}
            </MapContainer>
          </div>
        ) : (
          <div className="h-full overflow-y-auto p-4 bg-gray-50">
            <div className="max-w-2xl mx-auto space-y-3 pb-20">
              {filteredItems.length === 0 && <div className="text-center py-10 text-gray-400">尚無資料</div>}
              {filteredItems.map(item => (
                <div key={item.id} className="bg-white p-3 rounded-xl shadow-sm border border-gray-100 flex gap-3">
                   <div className="w-20 h-20 bg-gray-100 rounded-lg flex-shrink-0 overflow-hidden">
                     {item.image ? <img src={item.image} className="w-full h-full object-cover"/> : <div className="w-full h-full flex items-center justify-center"><Camera className="w-6 h-6 text-gray-300"/></div>}
                   </div>
                   <div className="flex-1 min-w-0">
                     <div className="flex justify-between items-start">
                       <h3 className="font-bold text-gray-800 truncate">{item.title}</h3>
                       <span className={`text-xs px-1.5 py-0.5 rounded ${item.status === 'police' ? 'bg-blue-100 text-blue-700' : 'bg-red-100 text-red-700'}`}>{item.status === 'police' ? '警局' : '原地'}</span>
                     </div>
                     <p className="text-xs text-gray-500 flex items-center gap-1"><MapPin className="w-3 h-3"/> {item.locationName}</p>
                     <p className="text-sm text-gray-600 mt-1 line-clamp-2">{item.description}</p>
                   </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* Modal - 新增物品 */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 z-[2000] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full max-w-lg h-[90vh] sm:h-auto rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
             <div className="flex justify-between items-center p-4 border-b">
               <h2 className="font-bold">新增物品</h2>
               <button onClick={() => setShowModal(false)}><X className="w-5 h-5 text-gray-400"/></button>
             </div>
             <div className="flex-1 overflow-y-auto p-4 space-y-4">
               
               {/* 1. 地址搜尋與地圖 */}
               <div className="space-y-2">
                 <label className="block text-sm font-bold text-gray-700">1. 標記位置</label>
                 <div className="flex gap-2">
                   <input 
                    type="text" 
                    value={addressSearchQuery} 
                    onChange={e=>setAddressSearchQuery(e.target.value)} 
                    placeholder="輸入地址 (例: 台科大)..." 
                    className="flex-1 p-2 border rounded-lg text-sm focus:ring-2 focus:ring-teal-500"
                   />
                   <button onClick={handleManualSearch} disabled={isSearchingAddress} className="bg-teal-600 text-white px-3 rounded-lg text-sm">
                     {isSearchingAddress ? <Loader2 className="w-4 h-4 animate-spin"/> : '搜尋'}
                   </button>
                 </div>
                 
                 <div className="h-48 bg-gray-100 rounded-lg relative overflow-hidden border border-gray-300">
                    <MapContainer center={mapCenter} zoom={15} style={{ height: '100%', width: '100%' }}>
                      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                      <MapController center={mapCenter} isModal={true} />
                      <LocationMarker setLocation={setSelectedLocation} isSelecting={true} />
                      {selectedLocation && <Marker position={selectedLocation} icon={createIcon('#10b981')} />}
                    </MapContainer>
                    
                    {!selectedLocation && (
                       <div className="absolute inset-0 bg-black/10 pointer-events-none flex items-center justify-center z-[500]">
                          <span className="bg-white/90 text-xs px-3 py-1 rounded-full shadow-lg text-gray-700 font-bold">
                            請在上方搜尋，或直接點擊地圖
                          </span>
                       </div>
                    )}
                    
                    {selectedLocation && (
                       <div className="absolute top-2 right-2 bg-green-500 text-white p-1 rounded-full shadow z-[500] animate-in zoom-in">
                          <CheckCircle2 className="w-4 h-4" />
                       </div>
                    )}
                 </div>
                 
                 <input type="text" value={formData.locationName} onChange={e=>setFormData({...formData, locationName:e.target.value})} placeholder="地點名稱 (自動帶入)" className="w-full p-2 border-b text-sm bg-transparent"/>
               </div>

               {/* 2. 照片 */}
               <div>
                  <label className="block text-sm font-bold mb-1">2. 照片</label>
                  <input type="file" accept="image/*" onChange={handleImageUpload} className="text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"/>
                  {formData.image && <img src={formData.image} className="mt-2 h-24 w-auto object-cover rounded border"/>}
               </div>

               {/* 3. 資訊 */}
               <div>
                 <label className="block text-sm font-bold mb-1">3. 物品資訊</label>
                 <input type="text" value={formData.title} onChange={e=>setFormData({...formData, title:e.target.value})} placeholder="物品名稱 (例: 錢包)" className="w-full p-2 border rounded-lg mb-2"/>
                 <textarea value={formData.description} onChange={e=>setFormData({...formData, description:e.target.value})} placeholder="描述特徵、顏色..." className="w-full p-2 border rounded-lg h-20 resize-none"></textarea>
               </div>
               
               {/* 4. 處置方式 (真實警局搜尋) */}
               <div className="space-y-2">
                 <label className="block text-sm font-bold">4. 處置方式</label>
                 <div className="grid grid-cols-2 gap-2">
                   <button onClick={()=>setFormData({...formData, status:'spot'})} className={`p-2 border rounded-lg text-sm transition-all ${formData.status==='spot'?'bg-red-50 border-red-500 text-red-700 shadow-sm':''}`}>放在原地</button>
                   <button onClick={()=>setFormData({...formData, status:'police'})} className={`p-2 border rounded-lg text-sm transition-all ${formData.status==='police'?'bg-blue-50 border-blue-500 text-blue-700 shadow-sm':''}`}>已交警局</button>
                 </div>
                 
                 {formData.status === 'police' && (
                   <div className="relative animate-in slide-in-from-top-2">
                     <div className="relative">
                        <input 
                          type="text" 
                          value={policeQuery} 
                          onChange={e=>{ setPoliceQuery(e.target.value); }} 
                          placeholder="輸入警局名稱搜尋 (如: 大安)" 
                          className="w-full p-2 pl-9 border border-blue-200 rounded-lg bg-blue-50 focus:ring-2 focus:ring-blue-500 outline-none"
                        />
                        {isSearchingPolice ? (
                          <Loader2 className="absolute left-3 top-2.5 w-4 h-4 animate-spin text-blue-500"/>
                        ) : (
                          <Search className="absolute left-3 top-2.5 w-4 h-4 text-blue-400"/>
                        )}
                     </div>
                     
                     {/* 真實搜尋結果下拉選單 */}
                     {showPoliceSuggestions && policeSearchResults.length > 0 && (
                       <div className="absolute bottom-full mb-1 w-full bg-white border border-gray-200 shadow-xl max-h-48 overflow-y-auto rounded-lg z-50">
                         {policeSearchResults.map((s, idx) => (
                           <div 
                              key={idx} 
                              onClick={()=>{ setPoliceQuery(s); setShowPoliceSuggestions(false); }} 
                              className="p-2.5 hover:bg-blue-50 cursor-pointer text-sm border-b last:border-0"
                           >
                             {s}
                           </div>
                         ))}
                       </div>
                     )}
                     {showPoliceSuggestions && policeSearchResults.length === 0 && policeQuery.length > 1 && !isSearchingPolice && (
                        <div className="text-xs text-gray-400 mt-1 pl-1">找不到相關警局，請嘗試其他關鍵字</div>
                     )}
                   </div>
                 )}
               </div>
             </div>
             
             <div className="p-4 border-t flex justify-end bg-gray-50">
               <button 
                onClick={handleAddItem} 
                disabled={isSubmitting} 
                className="bg-teal-600 hover:bg-teal-700 text-white px-6 py-2 rounded-lg font-bold shadow flex items-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
               >
                 {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                 確認發布
               </button>
             </div>
          </div>
        </div>
      )}
    </div>
  );
}