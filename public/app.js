'use strict';
// Tigalapan Grafika Print Hub: layar mengikuti simulasi yang disetujui. Semua aturan dan hak akses ditegakkan di server;
// pemeriksaan di sini hanya untuk tampilan. Data dinamis dirender lewat textContent.
const ROLES={master:'Master Akun',manager:'Manager',spv:'SPV Tigalapan Grafika',cs:'CS (DTF + Sublim)',crm:'CRM',store:'Store Head',op:'Operator Produksi',qc:'QC',gudang:'Gudang',fat:'FAT / Finance'};
const PAGES={masuk:'Masuk',dashboard:'Dashboard',input:'Input Order',cs:'Customer Service Desk',cekfile:'Cek File',toko:'Order',produksi:'Production Board',qc:'QC',serah:'Goods Issue',bayar:'Payment',papan:'Capacity Board',
pelanggan:'Database Customer',stok:'SKU & Inventory',cycle:'Cycle Count',loss:'Loss Sales & Log QC',harian:'Report: produksi per shift dan QC pagi',laporan:'Report',analysis:'Analysis',layanan:'Layanan & Harga',lacak:'Tracking',atur:'Pengaturan',pengguna:'Pengguna',akses:'Hak Akses',data:'Kelola Data',akun:'Akun Saya'};
const GROUPS=[['Ringkasan',['dashboard','papan','laporan','analysis']],['Order',['input','cs','toko','pelanggan','lacak']],['Produksi',['produksi','qc','serah']],['Keuangan dan data',['bayar','stok','cycle','loss']],['Referensi',['layanan']],['Admin',['atur','pengguna','akses','data']],['Akun',['masuk','akun']]];
const GRANTABLE=['dashboard','harian','laporan','analysis','input','cs','toko','pelanggan','produksi','qc','serah','bayar','stok','loss','layanan','lacak','papan','cycle'];
const GRANT_LABEL={laporan:'Report: penjualan, pembayaran, bahan',harian:'Report: produksi per shift dan QC pagi'};
const STAFF_ROLES=Object.keys(ROLES).filter(r=>r!=='master');
// Konstanta berikut harus sama dengan src/domain.ts (server yang menentukan harga dan aturan).
// Panjang film (cm) untuk q lembar satu ukuran, sama dengan filmCm di server (lebar cetak 58 cm).
const retailCm=(d,q)=>{let best=Infinity;for(const[a,b]of[[d.w,d.l],[d.l,d.w]]){const per=Math.floor(58/a);if(per>0)best=Math.min(best,Math.ceil(q/per)*b);}return best;};
const RETAIL={'DTF Logo':{s:'10 x 15 cm',w:15,l:10,p:[6000,5500,4500]},'DTF A':{s:'A5, 15 x 21 cm',w:21,l:15,p:[10000,9000,7000]},'DTF B':{s:'A4, 21 x 30 cm',w:30,l:21,p:[17000,16000,12000]},'DTF C':{s:'A3, 30 x 42 cm',w:42,l:30,p:[25000,23000,18000]},'DTF D':{s:'A2, 42 x 59 cm',w:59,l:42,p:[45000,41000,32000]}};
const WIDTHS=[['priceSub120','Lebar kain sampai 120 cm'],['priceSub160','Lebar kain 121 sampai 160 cm'],['priceSub180','Lebar kain 161 sampai 180 cm']];
const MACHINES={dtf:{n:'Printer DTF Rhinotec',svc:'dtf',norm:'normDtf'},subp:{n:'Printer Sublim',svc:'sub',norm:'normSubPrint'},cal:{n:'Mesin Press / Calender',svc:'sub',norm:'normPress'}};
const STATUS={cek:['Cek file oleh Operator','warn'],revisi:['Menunggu revisi file','bad'],bayar:['Menunggu pelunasan','warn'],antrian:['Antrian cetak',''],produksi:['Sedang cetak / press',''],curing:['Powder dan curing',''],qc:['Menunggu QC','warn'],packing:['Dikemas dan dilabeli','warn'],siap:['Siap kirim','ok'],selesai:['Selesai','ok'],ditolak:['Ditolak','bad']};
const FILE_CHECKS=['Format CDR, PDF, atau PNG transparan','Ukuran sesuai order','Font sudah di-outline','Resolusi minimal 300 DPI'];
const QC_CHECKS={dtf:['Warna sesuai','Bebas garis','Tinta tidak meleber','Powder matang merata','Qty sesuai'],sub:['Warna sesuai','Bebas garis','Tidak ghosting atau berbayang','Hasil press merata','Qty dan ukuran sesuai']};
const step=(time,title,checks,photo)=>({time,title,checks,photo});
const MORNING={
 dtf:[step('08.30-08.35','Persiapan mesin',['Mesin dan area kerja bersih, aman, serta mesin menyala sesuai prosedur','Tinta putih/CMYK, PET film, dan powder adhesive tersedia dan siap digunakan']),
  step('08.35-08.45','Cleaning dan nozzle check',['Cleaning sesuai kebutuhan; hasil nozzle check lengkap tanpa garis putus atau hilang'],'Nozzle check'),
  step('08.45-08.50','Test print dan curing',['Test print file standar: detail, warna, dan gambar sesuai file','Curing sesuai parameter; powder meleleh dan menempel merata'],'Test print'),
  step('08.50-08.55','Uji press dan daya lekat',['Press pada kain uji sesuai parameter; hasil transfer rata dan tidak mudah terkelupas'],'Hasil press'),
  step('08.55-08.57','Laporan hasil',['Hasil uji press dilaporkan kepada leader; kendala dan tindakan awal dicatat jika ada']),
  step('08.57-09.00','Kesiapan produksi',['Seluruh hasil QC sudah diperiksa, bahan cukup, serta mesin dan area aman untuk produksi'])],
 subp:[step('Usulan','Persiapan printer sublim',['Mesin dan area bersih dan aman','Tinta dan kertas sublim tersedia']),step('Usulan','Nozzle check dan test print',['Nozzle check lengkap','Test print sesuai file'],'Nozzle check / test print')],
 cal:[step('Usulan','Persiapan press',['Mesin dan area bersih dan aman','Suhu dan kecepatan sesuai instruksi']),step('Usulan','Uji transfer',['Hasil transfer pada kain uji rata dan warna sesuai'],'Hasil press')]};

// Nama bawaan akun master di data lama ditampilkan sebagai nama pemegang akunnya.
const nameOf=u=>u.role==='master'&&u.name==='Admin Sistem'?'Ahmad Assidiq':u.name;
// Ikon garis sederhana (24x24).
const ICONS={scale:'M12 4v16M6 20h12M4 7h16M7 7l-3 7a3 3 0 0 0 6 0zM17 7l-3 7a3 3 0 0 0 6 0z',sun:'M12 4V2M12 22v-2M4.9 4.9 3.5 3.5M20.5 20.5l-1.4-1.4M4 12H2M22 12h-2M4.9 19.1l-1.4 1.4M20.5 3.5l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',moon:'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',grid:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',chart:'M5 20V11M12 20V4M19 20v-6',plus:'M12 5v14M5 12h14',
 plusbox:'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM12 8v8M8 12h8',headset:'M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z',
 store:'M4 10v10h16V10M3 10l2-6h14l2 6zM10 20v-5h4v5',users:'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 6.5M17 14.5a6 6 0 0 1 4 5.5',
 search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',file:'M6 3h8l5 5v13H6zM14 3v5h5M9 13h6M9 17h6',layers:'M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
 check:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12l3 3 5-6',box:'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',wallet:'M4 7h15a1 1 0 0 1 1 1v11H5a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2h11v3M16 13h1',
 archive:'M4 4h16v5H4zM5 9v11h14V9M10 13h4',trend:'M3 7l6 6 4-4 8 8M21 11v6h-6',tag:'M3 12V4h8l10 10-8 8zM7.5 8.5h.01',sliders:'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
 user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',shield:'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',database:'M5 6c0-4 14-4 14 0s-14 4-14 0zM5 6v12c0 4 14 4 14 0V6M5 12c0 4 14 4 14 0',
 login:'M14 4h5v16h-5M3 12h11M10 8l4 4-4 4',logout:'M10 4H5v16h5M9 12h11M16 8l4 4-4 4',refresh:'M20 11a8 8 0 0 0-14-4.5L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4.5l2-2.5M20 20v-5h-5',
 truck:'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',coins:'M4 7c0-3 11-3 11 0s-11 3-11 0zM4 7v8c0 2 4 3 7 2M4 11c0 2 4 3 7 2M11 15c0-3 10-3 10 0s-10 3-10 0zM11 15v4c0 3 10 3 10 0v-4',alert:'M12 4l10 17H2zM12 10v5M12 18h.01',camera:'M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',image:'M4 5h16v14H4zM4 16l5-5 5 5 2-2 4 4M15.5 9.5h.01',eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',clock:'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',board:'M3 5h18v3H3zM3 10.5h12v3H3zM3 16h16v3H3z',chev:'M6 9l6 6 6-6',eyeoff:'M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.8M6.6 6.6A16.5 16.5 0 0 0 2 12s4 6 10 6a9.7 9.7 0 0 0 4-.9M9.9 9.9a3 3 0 0 0 4.2 4.2'};
const PAGE_ICON={masuk:'login',dashboard:'grid',papan:'board',harian:'file',laporan:'chart',analysis:'trend',input:'plusbox',cs:'headset',toko:'store',pelanggan:'users',lacak:'search',cekfile:'file',produksi:'layers',qc:'check',serah:'box',bayar:'wallet',stok:'archive',cycle:'scale',loss:'trend',layanan:'tag',atur:'sliders',pengguna:'user',akses:'shield',data:'database',akun:'user'};
// Mode terang / malam: disimpan di perangkat; tanpa pilihan mengikuti pengaturan sistem.
const themeNow=()=>document.documentElement.dataset.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
function setTheme(t){document.documentElement.dataset.theme=t;try{localStorage.setItem('sdp-theme',t);}catch{}}
try{const t=localStorage.getItem('sdp-theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;}catch{}
// Semua tombol mode (sidebar dan kepala Dashboard) ikut diperbarui saat salah satunya ditekan.
function paintThemeBtn(b){const dark=themeNow()==='dark',label=dark?'Ganti ke mode terang':'Ganti ke mode malam';b.title=label;b.setAttribute('aria-label',label);b.replaceChildren(icon(dark?'sun':'moon'));return b;}
function themeBtn(extra){return paintThemeBtn(h('button',{class:'themebtn'+(extra?' '+extra:''),type:'button',onclick:()=>{setTheme(themeNow()==='dark'?'light':'dark');document.querySelectorAll('.themebtn').forEach(paintThemeBtn);}}));}
function icon(name){const NS='http://www.w3.org/2000/svg',svg=document.createElementNS(NS,'svg'),p=document.createElementNS(NS,'path');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','i');svg.setAttribute('aria-hidden','true');p.setAttribute('d',ICONS[name]);svg.append(p);return svg;}

/** Kolom password dengan tombol mata untuk melihat atau menyembunyikan isinya. */
function eye(input){const btn=h('button',{type:'button','aria-label':'Tampilkan password','aria-pressed':'false',title:'Tampilkan password'},icon('eye'));
 btn.addEventListener('click',()=>{const show=input.type==='password';input.type=show?'text':'password';btn.setAttribute('aria-pressed',String(show));btn.setAttribute('aria-label',show?'Sembunyikan password':'Tampilkan password');btn.title=btn.getAttribute('aria-label');btn.replaceChildren(icon(show?'eyeoff':'eye'));input.focus();});
 return h('div',{class:'pw'},input,btn);}
let me=null,S=null,PUB=null;
// Backend: kosong = server Vercel + Supabase; berisi URL Apps Script = Google Spreadsheet (sementara).
const SHEETS=(window.SDP_CONFIG&&window.SDP_CONFIG.sheetsUrl)||'';
const API_LATEST=30; // versi kontrak server terbaru (apps-script/Code.gs dan src/routes/state.ts)
const SHEETS_MAX=8*1024*1024,BIG_MAX=50*1024*1024,PART=3*1024*1024; // berkas desain hingga 50 MB dikirim per potongan 3 MB
let token='';try{token=sessionStorage.getItem('sdp-token')||'';}catch(e){}
const setToken=t=>{token=t;try{t?sessionStorage.setItem('sdp-token',t):sessionStorage.removeItem('sdp-token');}catch(e){}};
const money=n=>n==null?'Belum diatur':'Rp '+Math.round(n).toLocaleString('id-ID');
const num=n=>Number(n).toLocaleString('id-ID',{maximumFractionDigits:2});
const dt=t=>t?new Date(t).toLocaleString('id-ID',{timeZone:'Asia/Makassar',weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' WITA':'Belum diatur';
const tier=q=>q<=11?0:q<=36?1:2;
const uid=()=>crypto.randomUUID();

function h(tag,attrs,...kids){const e=document.createElement(tag);for(const[k,v]of Object.entries(attrs||{})){if(v==null||v===false)continue;if(k.startsWith('on'))e.addEventListener(k.slice(2),v);else if(k!=='value')e.setAttribute(k,v===true?'':v);}
 for(const c of kids.flat(Infinity))if(c!=null&&c!==false)e.append(c.nodeType?c:document.createTextNode(String(c)));if(attrs&&attrs.value!=null)e.value=attrs.value;return e;}
const card=(...k)=>h('div',{class:'card'},...k);
const lab=(t,el)=>h('label',{},t,el);
const sel=(aria,opts,extra={})=>h('select',{'aria-label':aria,...extra},opts.map(([v,t])=>h('option',{value:v},t)));
const table=(cols,rows,empty='Belum ada data')=>h('div',{class:'tw'},h('table',{},h('thead',{},h('tr',{},cols.map(c=>h('th',{},c[0])))),h('tbody',{},rows.length?rows.map(r=>h('tr',{},cols.map(c=>h('td',{},c[1](r))))):h('tr',{},h('td',{colspan:cols.length,class:'muted'},empty)))));
let timer;function toast(t){const e=document.getElementById('toast');e.textContent=t;e.hidden=false;clearTimeout(timer);timer=setTimeout(()=>e.hidden=true,5000);}
const copy=(text,ok)=>navigator.clipboard.writeText(text).then(()=>toast(ok),()=>toast(text));
const checklist=items=>{const boxes=items.map(()=>h('input',{type:'checkbox'}));return{view:items.map((t,i)=>h('label',{class:'row'},boxes[i],t)),values:()=>boxes.map(b=>b.checked),all:()=>boxes.every(b=>b.checked),checkAll:()=>boxes.forEach(b=>b.checked=true)};};

// ---------- Komunikasi dengan server ----------
// Apps Script bisa antre kunci data hingga 25 detik lalu memproses: beri waktu lebih panjang agar tidak menyerah saat data sebenarnya tersimpan.
const TIMEOUT=SHEETS?120000:45000,UPLOAD_TIMEOUT=300000; // unggah foto asli lewat jaringan HP bisa lama
// Galat "network" berarti server tidak terjangkau atau bermasalah; layar menawarkan Coba Lagi.
const netError=(m,extra)=>Object.assign(new Error(m),{network:true},extra);
async function send(method,path,body){
 const ctl=new AbortController(),limit=setTimeout(()=>ctl.abort(),path.startsWith('/api/files/upload')?UPLOAD_TIMEOUT:TIMEOUT);
 try{
  if(SHEETS){
   // text/plain menghindari preflight CORS, yang tidak didukung Apps Script.
   // withState: aksi tulis meminta data layar terbaru dalam jawaban yang sama (hemat satu panggilan /api/state).
   const withState=wantState&&method!=='GET'&&!NO_STATE.test(path)||undefined;
   const res=await fetch(SHEETS,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({method,path,body,token,withState}),redirect:'follow',signal:ctl.signal});
   let j=null;try{j=await res.json();}catch(e){}
   if(!j)throw netError('Apps Script tidak merespons. Periksa URL dan izin deployment.');
   return j;
  }
  const headers={};if(me?.csrf&&method!=='GET')headers['X-CSRF-Token']=me.csrf;
  if(body!==undefined)headers['Content-Type']='application/json';
  const res=await fetch(path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin',signal:ctl.signal});
  let data=null;try{data=await res.json();}catch(e){}
  return{status:res.status,data};
 }catch(e){
  if(e.network)throw e;
  throw netError(ctl.signal.aborted?'Server terlalu lama merespons.':'Tidak dapat terhubung ke server. Periksa koneksi internet.');
 }finally{clearTimeout(limit);}
}
let pending=0,wantState=false,fresh=null;
// POST yang hanya membaca data atau mengunggah berkas tidak perlu membawa data layar.
const NO_STATE=/^\/api\/(files\/|auth\/|analytics$|daily$|capacity\/check$|customers\/(pick|search)$)/;
function setPending(d){pending+=d;document.getElementById('busy').hidden=pending<=0;}
/** quiet: penyegaran latar belakang, tanpa ikon loading. */
async function api(method,path,body,quiet){
 let res;if(!quiet)setPending(1);
 try{res=await send(method,path,body);}finally{if(!quiet)setPending(-1);}
 const{status,data}=res;
 if(method!=='GET')fresh=status<300&&res.state?res.state:null;
 if(SHEETS&&status===200&&path==='/api/auth/login')setToken(data.token);
 if(SHEETS&&path==='/api/auth/logout')setToken('');
 if(status===401&&me){me=null;S=null;setToken('');goto('masuk');throw Object.assign(new Error('Sesi berakhir, silakan masuk lagi.'),{status});}
 if(status>=500)throw netError(data?.error||'Server bermasalah ('+status+')',{status});
 if(status>=400)throw Object.assign(new Error(data?.error||'Permintaan gagal ('+status+')'),{status});
 return data;
}
async function load(quiet){
 if(!me&&(!SHEETS||token)){try{me=await api('GET','/api/auth/me',undefined,quiet);}catch(e){if(e.status!==401&&e.status!==403)throw e;me=null;setToken('');}}
 S=me&&!me.must_change?await api('GET','/api/state',undefined,quiet):null;
 if(!S&&!PUB)PUB=await api('GET','/api/public/info',undefined,quiet);
 netOk();
}
const spinner=t=>h('div',{class:'state',role:'status'},h('span',{class:'spin big'}),h('p',{},t));
let broken=null;
function showFail(){document.getElementById('view').replaceChildren(h('div',{class:'card state',role:'alert'},h('span',{class:'ico bad'},icon('alert')),h('h2',{},'Gagal terhubung'),h('p',{},broken.message),h('button',{class:'pri',onclick:connect},icon('refresh'),'Coba Lagi')));}
/** Muat data satu layar penuh: ikon loading, lalu halaman atau pesan gagal dengan Coba Lagi. */
async function connect(){
 broken=null;netOk();document.getElementById('view').replaceChildren(spinner('Menghubungkan ke server…'));
 try{await load();}catch(e){broken=e;showFail();return false;}
 render();return true;
}
function netOk(){document.getElementById('net').hidden=true;}
function netBar(text){const bar=document.getElementById('net');
 bar.replaceChildren(icon('alert'),h('span',{},text),h('button',{class:'pri',onclick:async()=>{netOk();try{await load();render();toast('Data dimuat ulang.');}catch(e){netBar('Masih gagal. '+e.message);}}},'Coba Lagi'),h('button',{onclick:netOk},'Tutup'));bar.hidden=false;}
const oops=e=>e.network?netBar(e.message+' Periksa apakah perubahan sudah tersimpan sebelum mengulang.'):toast(e.message);
/** Jalankan aksi, muat ulang data dari server, lalu tampilkan hasilnya. Tombol dikunci selama proses. */
async function act(ev,fn,msg){
 const b=ev?.currentTarget;if(b){b.disabled=true;b.classList.add('wait');}
 try{wantState=true;fresh=null;let r;try{r=await fn();}finally{wantState=false;}
  // Server Spreadsheet yang sudah baru mengirim data layar bersama jawaban aksi terakhir.
  if(fresh&&me){S=fresh;fresh=null;netOk();}else await load();render();const m=typeof msg==='function'?msg(r):msg;if(m)toast(m);}
 catch(e){oops(e);if(b){b.disabled=false;b.classList.remove('wait');}}
}
// Unggah dua langkah: izin dari server, unggah langsung ke storage, lalu konfirmasi.
const PHOTO_MAX=20*1024*1024;
// Sebagian HP tidak mengisi jenis berkas, terutama HEIC.
const mimeOf=f=>f.type||({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',heic:'image/heic',heif:'image/heif'})[f.name.split('.').pop().toLowerCase()]||'application/octet-stream';
/** Berkas dikirim apa adanya (tanpa diperkecil atau dikompres ulang). */
async function uploadFile(kind,file,label){
 const quiet=kind==='qc_photo'; // foto QC punya status sendiri per foto
 if(SHEETS){
  const big=kind==='artwork'&&S?.api>=14,max=kind==='qc_photo'&&S?.api>=4?PHOTO_MAX:big?BIG_MAX:SHEETS_MAX;
  if(file.size>max)throw new Error('Maksimal '+max/1048576+' MB selama memakai spreadsheet.'+(quiet?'':' Untuk file lebih besar, isi tautan Drive.'));
  const b64=blob=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>no(new Error('File tidak dapat dibaca'));r.readAsDataURL(blob);});
  if(big&&file.size>PART){let key,total=file.size,n=Math.ceil(total/PART);
   for(let i=0;i<n;i++){const r=await api('POST','/api/files/upload-part',{index:i,total_size:total,last:i===n-1,file_name:file.name,content_type:mimeOf(file),key,data:await b64(file.slice(i*PART,Math.min(total,(i+1)*PART)))},quiet);key=r.key;}
   return{key};}
  const data=await b64(file);
  return api('POST','/api/files/upload',{kind,label,file_name:file.name,content_type:mimeOf(file),data},quiet);
 }
 const init=await api('POST','/api/files/init',{kind,file_name:file.name,content_type:mimeOf(file),size_bytes:file.size},quiet);
 const{url,method,fields,file_field}=init.upload,fd=new FormData();
 for(const[k,v]of Object.entries(fields))fd.set(k,v);fd.set(file_field,file,file.name);
 const put=await fetch(url,{method,body:fd}).catch(()=>{throw netError('Unggah ke penyimpanan gagal. Periksa koneksi internet.');});if(!put.ok)throw new Error('Unggah ke penyimpanan gagal ('+put.status+')');
 await api('POST','/api/files/confirm',{key:init.key},quiet);return{key:init.key};
}
const upload=async(kind,file)=>(await uploadFile(kind,file)).key;

// ---------- Bantuan data ----------
const role=()=>me?.role||'public';
const is=(...r)=>role()==='master'||r.includes(role());
// Laporan Harian sudah digabung ke Report: hak 'harian' saja cukup untuk membuka Report (bagian produksi).
const allowed=()=>S?(S.pages.includes('harian')&&!S.pages.includes('laporan')?[...S.pages,'laporan']:S.pages):me?['akun']:['masuk','layanan','lacak'];
const HOME={public:'masuk',master:'dashboard',manager:'dashboard',spv:'dashboard',cs:'cs',crm:'pelanggan',store:'toko',op:'produksi',qc:'qc',gudang:'stok',fat:'bayar'};
const home=()=>{const p=HOME[role()],ok=allowed();return ok.includes(p)?p:ok[0];};
function goto(p){if(location.hash.slice(1)===p)render();else location.hash=p;}
const meterOf=o=>o.reworkM||o.meter;
const paidOf=o=>o.source==='DTF Pro'?o.total:o.pay.reduce((a,p)=>a+p.amount,0);
function payState(o){if(o.source==='DTF Pro')return['Lunas di DTF Pro','ok'];const v=paidOf(o);if(v>=o.total)return['Lunas','ok'];if(v>0)return['DP / sebagian','warn'];return['Belum bayar','bad'];}
// Curing setelah selesai cetak (finished terisi) tidak memakai mesin: order berikutnya boleh mulai cetak.
const busy=o=>o.status==='produksi'||(o.status==='curing'&&!o.finished);
const svcTag=s=>h('span',{class:'tag '+s},s==='dtf'?'DTF':'Sublim');
const typeTag=t=>h('span',{class:'tag'},t==='retail'?'Retail':'B2B Maklon');
const stTag=o=>h('span',{class:'tag '+STATUS[o.status][1]},STATUS[o.status][0]+(o.status==='antrian'&&o.stage==='cal'?' (press)':''));
const payTag=o=>{const[t,c]=payState(o);return h('span',{class:'tag '+c},t);};
const itemsText=o=>o.items.map(i=>i.name+' '+num(i.qty)+' '+i.unit).join(', ');
const fileView=o=>!o.file&&!o.fileKey&&o.source==='Moka'?h('span',{class:'tag warn'},'File desain belum ada (minta ke CS)'):o.fileKey?h('a',{href:'/api/files/'+o.fileKey},o.file+' (unduh)'):/^https?:\/\//.test(o.file)?h('a',{href:o.file,target:'_blank',rel:'noopener noreferrer'},o.file):o.file;
const trackLink=o=>location.origin+'/#lacak/'+o.track;
const resiText=o=>'Halo '+o.customer+', order '+o.id+' sudah kami terima. Nomor resi: '+o.track+'. Cek status: '+trackLink(o);
const resiBox=o=>h('div',{class:'resi'},h('span',{class:'small muted'},'Resi'),h('code',{},o.track),h('button',{onclick:()=>copy(o.track,'Resi disalin.')},'Salin resi'),h('button',{onclick:()=>copy(resiText(o),'Pesan untuk customer disalin.')},'Salin pesan customer'));
// Deadline disimpan "YYYY-MM-DD" atau "YYYY-MM-DD HH:MM" (WITA). Tanpa jam dianggap akhir hari.
const dlTime=d=>new Date(d.slice(0,10)+'T'+(d.slice(11)||'23:59')+':00+08:00').getTime();
const dlText=d=>!d?'':d.length>10?dt(dlTime(d)):new Date(d+'T12:00:00+08:00').toLocaleDateString('id-ID',{timeZone:'Asia/Makassar',weekday:'short',day:'numeric',month:'short'});
const lateTag=(o,end)=>o.deadline&&(end||Date.now())>dlTime(o.deadline)?h('span',{class:'tag bad'},end?'Lewat deadline':'Terlambat'):null;
const billText=o=>'Halo '+o.customer+', file order '+o.id+' sudah layak cetak. Total '+money(o.total)+', sisa '+money(o.total-paidOf(o))+'. Produksi dimulai setelah lunas. Cek status: '+trackLink(o);

// Kalender produksi mengikuti pengaturan server (blok jam efektif, hari libur).
const blocksOn=day=>{const c=S.calendar;return c.days?.[day]??(c.closedWeekdays.includes((day+4)%7)?[]:c.blocks);};
function addWork(start,sec){const c=S.calendar,M=60000,D=864e5,off=c.offsetMin*M;let left=sec*1000,day=Math.floor((start+off)/D),min=((start+off)-day*D)/M;
 for(let g=0;g<400;g++,day++,min=0){for(const[a,b]of blocksOn(day)){const f=Math.max(min,a);if(f>=b)continue;const av=(b-f)*M;if(left<=av)return day*D+f*M+left-off;left-=av;}}return null;}
const queueOf=m=>S.orders.filter(o=>o.stage===m&&(o.status==='antrian'||busy(o))).sort((a,b)=>busy(b)-busy(a)||(b.priority?1:0)-(a.priority?1:0)||a.approved-b.approved);
// Maintenance mesin: mesin tidak mencetak sampai perkiraan selesai; order yang tertahan di tengah cetak bergeser sepanjang downtime.
const maintOf=m=>S?.api>=32?(S.maintenance||[]).find(x=>x.machine===m&&x.end==null)||null:null;
const pausedSec=(m,from)=>S?.api>=32?(S.maintenance||[]).filter(x=>x.machine===m).reduce((a,x)=>{const e=x.end??x.expect;return a+(e>from?workSec(Math.max(x.start,from),e):0);},0):0;
const printEnd=(o,m,n)=>{const mt=maintOf(m),end=addWork(o.started,meterOf(o)*n+pausedSec(m,o.started));return mt?Math.max(end,mt.expect):end;};
function estimates(){const out={};for(const[m,d]of Object.entries(MACHINES)){const mt=maintOf(m);let cur=Math.max(Date.now(),mt?mt.expect:0);for(const o of queueOf(m)){const n=S.settings[d.norm];if(!n){out[o.id]=null;continue;}const end=busy(o)?printEnd(o,m,n):addWork(cur,meterOf(o)*n);out[o.id]=end;cur=Math.max(cur,end);}}return out;}

// ---------- Bahan: rekomendasi dan booking roll (dihitung server) ----------
const MATERIAL={dtf:'PET film',subp:'Kertas sublim',cal:'Kain'};
const hasMat=()=>S?.api>=6&&S.materials;
const needOf=(o,stage)=>hasMat()?S.materials.needs.find(n=>n.id===o.dbId&&n.stage===stage):null;
const rollCodes=(o,stage)=>{const main=S.mainSkus?.[stage]||[];return stage==='cal'&&o.fabric&&main.includes(o.fabric)?[o.fabric]:main;};
function matView(o,stage){const n=needOf(o,stage);if(!n)return h('span',{class:'small muted'},'-');
 return h('div',{class:'small'},n.picks.map(p=>h('div',{},h('b',{},p.lot),' · bin '+(p.bin||'-')+' · '+num3(p.take)+' m')),n.short?h('span',{class:'tag bad'},MATERIAL[stage]+' kurang '+num3(n.short)+' m'):null);}

// Form selesai produksi: roll yang direkomendasikan sudah terisi, operator menambah test print atau waste.
let finishForm=null;
function openFinish(o){const n=needOf(o,o.stage);
 finishForm={id:o.dbId,temp:'',seconds:'',rows:(n?.picks||[]).slice(0,5).map(p=>({lot:p.lot,produksi:String(p.take),test:'',reject:'',waste:'',note:''}))};
 const codes=rollCodes(o,o.stage),free=(S.rolls||[]).find(r=>codes.includes(r.sku));
 if(!finishForm.rows.length&&free)finishForm.rows.push({lot:free.lot,produksi:String(meterOf(o)),test:'',reject:'',waste:'',note:''});
 render();document.getElementById('finish')?.scrollIntoView({block:'center'});}
function finishCard(o){if(o.stage==='dtf'&&S.api>=17&&S.film?.loaded&&!finishForm.manual)return autoFinishCard(o);
 const paper=o.stage==='subp'&&S.api>=28&&!finishForm.manual?(S.supply?.slots||[]).find(x=>x.main&&x.loaded):null;if(paper)return paperFinishCard(o,paper);const f=finishForm,stage=o.stage,codes=rollCodes(o,stage),rolls=(S.rolls||[]).filter(r=>codes.includes(r.sku)),recommended=needOf(o,stage)?.picks.map(p=>p.lot)||[];
 const field=(obj,k,aria,extra={})=>h('input',{'aria-label':aria,value:obj[k],oninput:e=>obj[k]=e.target.value,...extra}),number=(obj,k,aria)=>field(obj,k,aria,{type:'number',min:0,step:'0.001',inputmode:'decimal',placeholder:'0'});
 const rows=f.rows.map((r,i)=>h('div',{class:'material'},h('div',{class:'f'},lab('Roll '+(i+1),sel('Roll '+(i+1),rolls.map(x=>[x.lot,x.lot+' · '+x.sku+' · bin '+x.bin+' · sisa '+num3(x.left)+(recommended.includes(x.lot)?' · disarankan':'')]),{value:r.lot,onchange:e=>r.lot=e.target.value})),
   lab('Produksi (m)',number(r,'produksi','Produksi roll '+(i+1))),lab('Test print (m)',number(r,'test','Test print roll '+(i+1))),lab('Reject (m)',number(r,'reject','Reject roll '+(i+1))),lab('Waste (m)',number(r,'waste','Waste roll '+(i+1))),lab('Keterangan',field(r,'note','Keterangan roll '+(i+1),{placeholder:'wajib untuk reject, waste, atau ganti roll',list:'alasan'}))),
   h('button',{type:'button',onclick:()=>{f.rows.splice(i,1);render();}},'Hapus baris')));
 const send=ev=>{if(stage==='cal'&&!(Number(f.temp)>0&&Number(f.seconds)>0))return toast('Isi suhu dan lama press.');
  const materials=f.rows.map(r=>({lot:r.lot,note:r.note.trim()||undefined,...Object.fromEntries(['produksi','test','reject','waste'].map(k=>[k,Math.round((Number(r[k])||0)*1000)/1000]))}));
  if(rolls.length&&!materials.length)return toast('Catat roll yang dipakai untuk order ini.');
  let extra;try{extra=resultBody(o,f);}catch(e){return toast(e.message);}
  act(ev,async()=>{const res=await api('POST',`/api/orders/${o.dbId}/finish`,{materials,...extra,...(stage==='cal'?{temp:Number(f.temp),seconds:Number(f.seconds)}:{})});finishForm=null;return res;},r=>resultMsg(r,(r.next==='press'?'Print selesai, lanjut press.':'Selesai. Order menunggu QC.')+(r.rolls?' Stok roll sudah dipotong.':' Tanpa catatan bahan.')));};
 return h('div',{class:'card finish',id:'finish'},reasonList(),h('div',{class:'row'},h('h2',{},'Selesaikan '+o.id+' · '+o.customer),h('span',{class:'tag'},MACHINES[stage].n),h('button',{onclick:()=>{finishForm=null;render();}},'Batal')),
  stage!=='cal'?null:h('div',{class:'f'},lab('Suhu press (°C)',field(f,'temp','Suhu',{type:'number'})),lab('Lama press (detik)',field(f,'seconds','Lama detik',{type:'number'}))),
  h('h3',{class:'mt'},'Bahan dipakai: '+MATERIAL[stage]+', kebutuhan '+num3(meterOf(o))+' m'),
  rolls.length?[rows,f.rows.length<5?h('button',{type:'button',onclick:()=>{f.rows.push({lot:rolls[0].lot,produksi:'',test:'',reject:'',waste:'',note:''});render();}},icon('plus'),'Tambah roll'):null]:h('p',{class:'tag warn'},MATERIAL[stage]+' belum ada di rak. Selesai akan disimpan tanpa catatan bahan; lakukan GR dan put away.'),
  resultPick(o,f),
  h('div',{class:'mt'},h('button',{class:'pri big',onclick:send},'Simpan dan selesaikan')));}

// ---------- Monitoring produksi (perkiraan dari norma waktu, bukan sensor mesin) ----------
const DELAY_TOLERANCE=5*60000;
/** Detik kerja efektif antara dua waktu. */
function workSec(a,b){const M=60000,D=864e5,off=S.calendar.offsetMin*M;let t=0;for(let d=Math.floor((a+off)/D);d<=Math.floor((b+off)/D);d++)for(const[x,y]of blocksOn(d)){const s=Math.max(d*D+x*M-off,a),e=Math.min(d*D+y*M-off,b);if(e>s)t+=e-s;}return t/1000;}
/** Batas SLA standar bila order tanpa deadline: masuk sebelum 12.00 selesai hari itu, selebihnya hari kerja berikutnya. */
function slaOf(t){const M=60000,D=864e5,off=S.calendar.offsetMin*M;let day=Math.floor((t+off)/D);if((t+off)-day*D>=12*36e5)day++;for(let i=0;i<60;i++,day++){const b=blocksOn(day);if(b.length)return day*D+Math.max(...b.map(x=>x[1]))*M-off;}return t;}
const dueOf=o=>o.deadline?dlTime(o.deadline):slaOf(o.approved||o.created);
const finishSec=o=>((o.service==='dtf'?S.settings.finDtf:S.settings.finSub)||0)*60+cureSec(o);
// Curing DTF setelah selesai cetak (finished terisi): mesin DTF masih terpakai sampai Selesai curing.
const cureSec=o=>o.service==='dtf'&&S.api>=24?(S.settings.cureDtf??10)*60:0,curing=o=>o.status==='curing'&&!!o.finished;
/** Overdue: sudah lewat deadline. Delay: melebihi norma, atau diperkirakan baru siap setelah deadline. */
function conditionOf(o,end){const now=Date.now(),due=dueOf(o);if(now>due)return['Overdue','bad'];const n=S.settings[MACHINES[o.stage].norm];if(!n||!end)return['Norma belum diatur',''];
 if(busy(o)){const planned=addWork(printEnd(o,o.stage,n),o.status==='curing'?finishSec(o):0);if(now>planned+DELAY_TOLERANCE)return['Delay','warn'];}
 return addWork(Math.max(end,now),finishSec(o))>due?['Delay','warn']:['On track','ok'];}
const span=ms=>{const m=Math.round(Math.abs(ms)/60000);return m<60?m+' menit':Math.floor(m/60)+' jam '+(m%60)+' menit';};
function queueRows(svc){const est=estimates(),rows=[];for(const[m,d]of Object.entries(MACHINES)){if(svc!=='all'&&d.svc!==svc)continue;let free=Math.max(Date.now(),maintOf(m)?.expect||0);for(const o of queueOf(m)){const end=est[o.id];rows.push({o,m,end,start:busy(o)?o.started:end?addWork(free,0):null});if(end)free=Math.max(free,end);}}
 return rows.sort((a,b)=>busy(b.o)-busy(a.o)||(a.start??Infinity)-(b.start??Infinity));}
function printerIcon(on){const NS='http://www.w3.org/2000/svg',svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 64 64');svg.setAttribute('aria-hidden','true');
 const add=(tag,attrs)=>{const e=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,v);svg.append(e);};
 add('rect',{class:'paper',x:19,y:5,width:26,height:17,rx:2});add('rect',{class:'box',x:7,y:20,width:50,height:25,rx:6});add('circle',{class:'lamp',cx:48,cy:28,r:3});add('rect',{class:'slot',x:15,y:35,width:34,height:4,rx:2});add('path',{class:'sheet',d:'M19 38h26v20H19zM24 44h16M24 50h11'});
 return h('span',{class:'printer'+(on?' run':'')},svg);}
let ticker=[];
const cureNote=m=>{const l=(S.orders||[]).filter(o=>o.stage===m&&curing(o));return l.length?h('div',{class:'small'},h('span',{class:'tag warn'},'Sedang curing: '+l.length),' '+l.map(o=>o.id).join(', ')):null;};
function monitorCard(m){const q=queueOf(m),o=q.find(busy),d=MACHINES[m],next=q.find(x=>!busy(x));
 const tip=o?[h('b',{},'Sedang dikerjakan'),h('span',{},'Order '+o.id),h('span',{},'Customer: '+o.customer),h('span',{},num(meterOf(o))+' m · '+itemsText(o)),h('span',{},'Resi '+o.track)]
  :[h('b',{},'Mesin idle'),h('span',{},next?'Berikutnya '+next.id+' · '+next.customer+' · '+num(meterOf(next))+' m':'Belum ada antrian')];
 const icon_=h('div',{class:'machine-icon',tabindex:0,'aria-label':tip.map(x=>x.textContent).join('. ')},printerIcon(!!o),h('div',{class:'tip',role:'tooltip'},tip));
 const state=h('span',{class:'tag'}),head=h('div',{class:'row'},h('h3',{},d.n),svcTag(d.svc),state);
 const mt=maintOf(m),mtLine=mt?h('div',{class:'small'},h('span',{class:'tag bad'},'Maintenance'),' '+mt.no+' · '+mt.cause+' · sejak '+clock(mt.start)+', perkiraan selesai '+dt(mt.expect)):null;
 if(!o){state.textContent=mt?'Maintenance':'Siap (idle)';if(mt)state.className='tag bad';return h('div',{class:'monitor','data-state':mt?'bad':''},icon_,h('div',{class:'info'},head,mtLine||h('div',{class:'muted'},next?'Menunggu mulai: '+next.id+' · '+next.customer:'Tidak ada order di antrian'),qcTag(m),cureNote(m)));}
 const n=S.settings[d.norm],fill=h('i'),meterText=h('b'),timeText=h('div',{class:'small'});
 const planned=n?printEnd(o,m,n):null;
 const update=()=>{const now=Date.now(),total=meterOf(o),done=o.status==='curing'?total:n?Math.min(total,Math.max(0,workSec(o.started,now)-pausedSec(m,o.started)+(mt?Math.max(0,workSec(now,mt.expect)):0))/n):null,pct=done==null?0:Math.round(done/total*100);
  const[label,cls]=mt?['Maintenance','bad']:conditionOf(o,planned);state.textContent=label;state.className='tag '+cls;fill.style.width=pct+'%';icon_.parentElement?.setAttribute('data-state',cls);
  meterText.textContent=done==null?'Norma waktu belum diatur':'±'+num(Math.floor(done*10)/10)+' m dari '+num(total)+' m ('+pct+'%)';
  timeText.textContent=!planned?'':curing(o)?'Cetak selesai '+clock(o.finished)+', sedang curing sampai ±'+clock(addWork(o.finished,cureSec(o)))+'. Tekan Selesai curing bila sudah rampung.':o.status==='curing'?'Cetak selesai, sedang powder dan curing.':now<=planned?'Sisa waktu cetak ±'+span(workSec(now,planned)*1000)+(workSec(now,now+60000)?'':' (di luar jam produksi)'):'Melewati perkiraan selesai '+span(now-planned)+'. Tekan selesai bila sudah rampung.';};
 const card_=h('div',{class:'monitor on'},icon_,h('div',{class:'info'},head,h('div',{},h('b',{},o.id),' · '+o.customer+' · Resi '+o.track),
  mtLine,h('div',{class:'progress',role:'img','aria-label':'Progres cetak'},fill),h('div',{class:'row'},meterText,h('span',{class:'tag'},STATUS[o.status][0])),timeText,
  hasMat()?h('div',{},h('span',{class:'small muted'},MATERIAL[o.stage]+':'),matView(o,o.stage)):null,h('div',{class:'small muted'},'Mulai '+dt(o.started)+' · Perkiraan selesai '+(planned?dt(planned):'belum dapat dihitung')+' · '+(o.deadline?'Deadline ':'SLA ')+dt(dueOf(o))),cureNote(m)));
 ticker.push(update);update();return card_;}
function liveParts(svc){ticker=[];const rows=queueRows(svc),counts={};for(const r of rows){const k=conditionOf(r.o,r.end)[0];counts[k]=(counts[k]||0)+1;}
 return[card(h('div',{class:'row'},h('h2',{},'Monitoring produksi'),[['On track','ok'],['Delay','warn'],['Overdue','bad']].map(([k,c])=>h('span',{class:'tag '+c},k+' '+(counts[k]||0)))),
   h('p',{class:'small muted'},'Diperbarui otomatis. Meter tercetak adalah perkiraan dari waktu mulai dan norma waktu, bukan sensor mesin. Arahkan kursor atau ketuk ikon printer untuk rincian.'),
   h('div',{class:'monitors'},Object.keys(MACHINES).filter(m=>svc==='all'||MACHINES[m].svc===svc).map(monitorCard))),
  card(h('h2',{},'Jadwal antrian ('+rows.length+' order)'),table([['Urutan',r=>rows.indexOf(r)+1],['Order',r=>h('span',{},r.o.id,h('br'),h('span',{class:'small muted'},r.o.track))],['Customer',r=>r.o.customer],['Mesin',r=>MACHINES[r.m].n],['Meter',r=>num(meterOf(r.o))],['Bahan',r=>matView(r.o,r.m)],['Status',r=>stTag(r.o)],
   ['Mulai',r=>r.start?dt(r.start):'Belum dapat dihitung'],['Perkiraan selesai',r=>r.end?dt(r.end):'Norma belum diatur'],['Deadline / SLA',r=>(r.o.deadline?'':'SLA ')+dt(dueOf(r.o))],['Kondisi',r=>{const[t,c]=conditionOf(r.o,r.end);return h('span',{class:'tag '+c},t);}]],rows,'Antrian kosong. Order masuk setelah lunas.'))];}
function paintLive(){const box=document.getElementById('live');if(box&&!box.querySelector('.machine-icon:hover,.machine-icon:focus'))box.replaceChildren(...liveParts(prodSvc));}

// ---------- Kapasitas produksi (dihitung server) ----------
const hasCap=()=>S?.api>=3&&S.capacity;
const dayText=d=>new Date(d+'T12:00:00+08:00').toLocaleDateString('id-ID',{timeZone:'Asia/Makassar',weekday:'short',day:'numeric',month:'short'});
const capDays=m=>S.capacity.days.filter(d=>d.machine===m);
const bar=d=>{const used=d.capacity?Math.min(100,Math.round((d.capacity-d.free)/d.capacity*100)):100;return h('span',{class:'bar'+(used>=100?' full':used>=75?' high':''),role:'img','aria-label':used+'% terpakai'},h('i',{style:'width:'+used+'%'}));};
const machinesOf=svc=>Object.keys(MACHINES).filter(m=>(svc==='all'||MACHINES[m].svc===svc)&&capDays(m).length);
function capTable(svc){const list=machinesOf(svc);if(!list.length)return h('p',{class:'muted'},'Norma waktu belum diatur, kapasitas belum dapat dihitung.');
 return table([['Tanggal',d=>dayText(d)+(d===S.today?' (hari ini)':'')],...list.map(m=>[MACHINES[m].n,d=>{const r=capDays(m).find(x=>x.day===d);return r?h('div',{class:'capcell'},h('span',{},h('b',{},'Sisa '+num(r.free)+' m'),' dari '+num(r.capacity)+' m'),bar(r)):'-';}])],[...new Set(S.capacity.days.filter(d=>list.includes(d.machine)).map(d=>d.day))].sort());}
function capCard(m){const rows=capDays(m),today=rows.find(d=>d.day===S.today),next=rows.find(d=>d.free>0),slots=S.capacity.slots.filter(x=>x.machine===m),held=slots.filter(x=>x.hold).length,end=slots.reduce((a,x)=>Math.max(a,x.end),0),go=openTo(['input','produksi'],MACHINES[m].svc);
 return h(go?'a':'div',{class:'card cap',...go},h('div',{class:'row'},h('h3',{},'Kapasitas hari ini · '+MACHINES[m].n),svcTag(MACHINES[m].svc)),
  today?[h('div',{class:'kpi'},num(today.free)+' m'),h('div',{class:'small muted'},'tersisa dari '+num(today.capacity)+' m'),bar(today)]:[h('div',{class:'kpi'},'Belum ada jadwal'),h('div',{class:'small muted'},next?'Slot berikutnya '+dayText(next.day)+', '+num(next.free)+' m':'Belum ada slot')],
  h('div',{class:'small muted'},(end?'Antrian terisi sampai '+dt(end):'Antrian kosong')+(held?' · '+held+' slot ditahan, belum lunas':'')));}
const capCards=()=>hasCap()?h('div',{class:'caps'},Object.keys(MACHINES).filter(m=>capDays(m).length).map(capCard)):null;
const holdTag=o=>{if(!hasCap()||!['cek','revisi','bayar'].includes(o.status)||paidOf(o)>=o.total)return null;const until=o.created+S.settings.holdMin*60000;return h('span',{class:'tag '+(Date.now()<until?'warn':'bad')},Date.now()<until?'Slot ditahan sampai '+dt(until):'Slot dilepas, belum lunas');};
function bookingCard(svc){const list=S.capacity.slots.filter(x=>machinesOf(svc).includes(x.machine)).sort((a,b)=>a.start-b.start);
 return card(h('h2',{},'Jadwal yang sudah terbooking'),h('p',{class:'small muted'},'Jam rencana sudah memperhitungkan batas jual '+S.settings.capPct+'% kapasitas. Slot Sementara dilepas bila belum lunas dalam '+num(S.settings.holdMin/60)+' jam.'),
  table([['Mulai',x=>dt(x.start)],['Selesai',x=>dt(x.end)],['Mesin',x=>MACHINES[x.machine].n],['Order',x=>{const o=S.orders.find(y=>y.dbId===x.id);return x.order_no+(o?' · '+o.customer:'');}],['Meter',x=>num(x.meter)],['Booking',x=>h('span',{class:'tag '+(x.hold?'warn':'ok')},x.hold?'Sementara':'Pasti')]],list,'Belum ada jadwal terbooking'));}
function overtimeCard(){const day=h('input',{type:'date',value:S.today,'aria-label':'Tanggal lembur'}),from=h('input',{type:'time',value:'21:30','aria-label':'Mulai lembur'}),to=h('input',{type:'time',value:'23:00','aria-label':'Selesai lembur'}),why=h('input',{placeholder:'Alasan lembur','aria-label':'Alasan lembur'});
 return card(h('h2',{},'Lembur'),h('p',{class:'small muted'},'Menambah jam kerja pada satu tanggal, termasuk hari libur. Kapasitas langsung bertambah.'),
  is('spv')?h('div',{class:'row'},day,from,to,why,h('button',{class:'pri',onclick:ev=>{if(!why.value.trim())return toast('Isi alasan lembur.');act(ev,()=>api('POST','/api/capacity/overtime',{day:day.value,start:from.value,end:to.value,reason:why.value}),'Jam lembur ditambahkan.');}},'Tambah lembur')):null,
  table([['Tanggal',o=>dayText(o.day)],['Jam',o=>o.start+' - '+o.end],['Alasan',o=>o.reason],['Oleh',o=>o.by],['Aksi',o=>is('spv')?h('button',{class:'d',onclick:ev=>act(ev,()=>api('POST','/api/capacity/overtime',{day:o.day,remove:true}),'Lembur tanggal itu dihapus.')},'Hapus'):'-']],S.capacity.overtime,'Belum ada jadwal lembur'));}

// ---------- Halaman ----------
const V={};
let tab='dtf';
const prices=()=>(S||PUB).settings;
const priceText=()=>['DAFTAR HARGA TIGALAPAN GRAFIKA','','DTF maklon: '+money(prices().priceDtf)+' per meter','','DTF retail per lembar (1-11 / 12-36 / 37+ pcs):',...Object.entries(RETAIL).map(([k,d])=>k+' ('+d.s+'): '+d.p.map(money).join(' / ')),
 ...(WIDTHS.some(([k])=>prices()[k])?['','Sublim print + press per meter:',...WIDTHS.filter(([k])=>prices()[k]).map(([k,t])=>t+': '+money(prices()[k]))]:[]),'','Kirim file siap cetak ke CS.'].join('\n');
const faq=(q,a)=>h('details',{},h('summary',{},q),h('p',{},a));
V.layanan=()=>{const isDtf=tab==='dtf',pick=(k,t)=>h('button',{class:tab===k?'pri':'','aria-pressed':tab===k?'true':'false',onclick:()=>{tab=k;render();}},t);
 const flow=a=>h('ol',{class:'steps'},a.map(t=>h('li',{},t)));
 const dtf=[card(h('div',{class:'row'},svcTag('dtf'),h('h2',{},'DTF print transfer')),h('p',{},'Gambar dicetak di film, diberi powder, lalu dikeringkan. Hasilnya transfer siap press untuk kaos dan apparel.'),flow(['CS terima file final','Pelunasan','Cetak film (powder dan curing di mesin)','QC','Kemas dan label','Siap kirim'])),
  card(h('h2',{},'Harga maklon'),h('p',{class:'total'},money(prices().priceDtf)+' per meter'),h('p',{class:'small muted'},'Lebar cetak 58 cm.')),
  card(h('h2',{},'Harga retail per lembar'),table([['Ukuran',([k,d])=>k+' ('+d.s+')'],['1 sampai 11 pcs',([,d])=>money(d.p[0])],['12 sampai 36 pcs',([,d])=>money(d.p[1])],['37 pcs ke atas',([,d])=>money(d.p[2])]],Object.entries(RETAIL)),h('p',{class:'small muted'},'Jumlah dihitung per ukuran dalam satu order.'))];
 const sub=[card(h('div',{class:'row'},svcTag('sub'),h('h2',{},'Sublim print dan press')),h('p',{},'Gambar dicetak di kertas sublim, lalu dipindahkan ke kain dengan press. Hasil diserahkan sampai tahap press, tanpa potong dan jahit.'),flow(['CS terima file final','Pelunasan','Print kertas','Press ke kain','QC','Kemas dan label','Siap kirim'])),
  card(h('h2',{},'Harga per meter'),table([['Lebar kain',r=>r[1]],['Harga per meter',r=>money(prices()[r[0]])]],WIDTHS))];
 return[h('h1',{},'Layanan dan harga'),h('div',{class:'row'},pick('dtf','DTF'),pick('sub','Sublim'),h('button',{onclick:()=>copy(priceText(),'Daftar harga disalin. Tempel di chat WhatsApp.')},'Salin daftar harga untuk chat')),isDtf?dtf:sub,
 card(h('h2',{},'Tanya jawab'),faq('Bagaimana cara order?','Kirim chat ke CS atau datang ke toko. CS atau Store Head yang memasukkan order.'),faq('File apa yang diterima?','CDR, PDF, atau PNG transparan, ukuran sesuai order, font sudah di-outline, resolusi minimal 300 DPI.'),faq('Apakah Tigalapan Grafika membuatkan desain?','Tidak. Customer mengirim file yang sudah siap cetak.'),faq('Sampai tahap apa pekerjaan sublim?','Sampai press ke kain. Potong dan jahit tidak termasuk.'))];};

let newOrder=null;
// Jam 24 jam (WITA) dengan dua pilihan, tidak bergantung pada pengaturan AM/PM perangkat. .value bernilai "HH:MM" atau kosong.
function timeField(id){const two=n=>String(n).padStart(2,'0'),hh=h('select',{id:id+'-h','aria-label':'Jam',style:'width:78px'},h('option',{value:''},'--'),...Array.from({length:24},(_,i)=>h('option',{value:two(i)},two(i)))),
 mm=h('select',{id:id+'-m','aria-label':'Menit',style:'width:78px'},h('option',{value:''},'--'),...Array.from({length:12},(_,i)=>h('option',{value:two(i*5)},two(i*5)))),
 wrap=h('div',{id,class:'time24'},hh,h('span',{},':'),mm,h('span',{class:'muted small'},'WITA'));
 hh.addEventListener('change',()=>{if(hh.value&&!mm.value)mm.value='00';if(!hh.value)mm.value='';});
 Object.defineProperty(wrap,'value',{get:()=>hh.value&&mm.value?hh.value+':'+mm.value:'',set:v=>{const[a,b]=String(v||'').split(':');hh.value=a||'';mm.value=b||'';}});return wrap;}
// Daftar ringkas customer untuk pencarian di Input Order: dimuat sekali, disegarkan tiap 5 menit atau setelah data berubah.
let custList={rows:null,at:0,p:null};
function pickList(){if(custList.rows&&Date.now()-custList.at<300000)return Promise.resolve(custList.rows);
 return custList.p||(custList.p=api('POST','/api/customers/pick',{}).then(d=>{custList={rows:d.rows.map(r=>Object.fromEntries(d.cols.map((k,i)=>[k,r[i]]))),at:Date.now(),p:null};return custList.rows;},e=>{custList.p=null;throw e;}));}
const dropPickList=()=>{custList.at=0;};
const SEGMENT={internal:'Internal (toko)',external:'External'},SALES={maklon:'Maklon',retail:'Retail'},PRICING={meter:'Per meter',ukuran:'Per ukuran'};
const segText=c=>c.segment==='internal'?SEGMENT.internal:c.segment==='external'?SEGMENT.external:'';
const custTags=c=>[h('span',{class:'tag'},c.code),h('span',{class:'tag '+(c.segment==='internal'?'ok':'')},c.segment==='internal'?SEGMENT.internal:SEGMENT.external),c.sales_type?h('span',{class:'tag'},SALES[c.sales_type]):null,c.pricing?h('span',{class:'tag'},PRICING[c.pricing]):null,c.city?h('span',{class:'muted'},c.city):null].filter(Boolean);
let capOpen=false;
V.input=()=>{const mine=role()==='store',requestKey=uid();
 const type=h('select',{id:'type'},h('option',{value:'maklon'},'B2B / Maklon'),h('option',{value:'retail'},'Retail')),svc=h('select',{id:'svc'});
 if(mine)type.value='retail';
 const setSvcOptions=()=>{const list=type.value==='retail'?[['dtfr','DTF per ukuran'],['dtfm','DTF per meter'],['sub','Sublim print + press']]:[['dtfm','DTF per meter'],['dtfr','DTF per ukuran'],['sub','Sublim print + press']],keep=svc.value;svc.replaceChildren(...list.map(([v,t])=>h('option',{value:v},t)));svc.value=list.some(x=>x[0]===keep)?keep:list[0][0];};
 setSvcOptions();
 const src=h('select',{id:'src'},(mine?['Toko']:['WhatsApp','Datang langsung','Toko']).map(x=>h('option',{},x))),detail=h('div'),sum=h('div',{class:'total'},'Rp 0');
 // Nama dan nomor HP: cari customer terdaftar (kode, nama, atau nomor; tahan salah ketik). Pilih = data terisi otomatis.
 // Customer baru cukup diketik manual. Daftar ringkas dimuat sekali lalu dicari di browser.
 let picked=null;
 const cust=h('input',{id:'cust',autocomplete:'off'}),wa=h('input',{id:'wa',inputmode:'tel'}),found=h('div',{class:'combo',id:'combo-list',role:'listbox',hidden:true}),nameText=h('span',{}),nameLabel=h('label',{},nameText,cust);
 const who=h('div',{class:'row small',hidden:true});
 const clearBtn=h('button',{type:'button',hidden:true,onclick:()=>{picked=null;cust.value='';wa.value='';cust.readOnly=false;wa.readOnly=false;clearBtn.hidden=true;who.hidden=true;cust.focus();}},'Ganti customer');
 const canPick=()=>true;
 let findNo=0,findTimer=0;
 const showFound=on=>{found.hidden=!on;};
 // Memilih customer mengisi nama, nomor, sales type, dan layanan sesuai basis harganya (per meter atau per ukuran).
 const pick=c=>{picked=c;cust.value=c.name;wa.value=c.wa||'';cust.readOnly=true;wa.readOnly=!!c.wa;clearBtn.hidden=false;showFound(false);
  let redraw=false;if(c.sales_type&&!mine&&type.value!==c.sales_type){type.value=c.sales_type;setSvcOptions();redraw=true;}
  const want=c.pricing==='meter'?'dtfm':c.pricing==='ukuran'?'dtfr':null;if(want&&svc.value!=='sub'&&svc.value!==want&&[...svc.options].some(o=>o.value===want)){svc.value=want;redraw=true;}
  if(redraw)draw();who.replaceChildren(...custTags(c));who.hidden=false;};
 async function loadFound(){if(!canPick()||picked)return;const q=cust.value.trim(),no=++findNo;
  try{let rows;try{rows=SDPMatch.rankCustomers(await pickList(),q,10);}catch(e){if(e.status!==404)throw e;rows=(await api('POST','/api/customers/search',{q})).rows.filter(c=>c.status!=='ditolak').slice(0,10);}
   if(no!==findNo||picked)return;
   found.replaceChildren(...rows.length?rows.map(c=>h('button',{type:'button',role:'option',onmousedown:e=>e.preventDefault(),onclick:()=>pick(c)},h('b',{},c.name),h('span',{class:'small muted'},[c.code,c.wa||'tanpa nomor',c.city,segText(c),c.sales_type?SALES[c.sales_type]:'',c.pricing?PRICING[c.pricing]:'',c.active===0?'tidak aktif':''].filter(Boolean).join(' · ')))):[h('p',{class:'small muted',style:'padding:8px 12px;margin:0'},q?'Tidak ada yang mirip. Lanjutkan mengetik nama dan isi nomor HP untuk customer baru.':'Belum ada customer terdaftar.')]);
   showFound(true);}catch(e){if(no===findNo){found.replaceChildren(h('p',{class:'small',style:'padding:8px 12px;margin:0;color:var(--bad)'},e.message||'Gagal memuat customer.'));showFound(true);}}}
 cust.addEventListener('input',()=>{clearTimeout(findTimer);if(canPick())findTimer=setTimeout(loadFound,custList.rows?60:220);});
 cust.addEventListener('focus',loadFound);
 cust.addEventListener('blur',()=>setTimeout(()=>showFound(false),150));
 cust.addEventListener('keydown',e=>{if(e.key==='Escape')showFound(false);if(e.key==='Enter'&&canPick()&&!picked){const first=found.querySelector('button');if(first){e.preventDefault();first.click();}}});
 const drawWho=()=>{nameText.textContent='Customer (ketik kode, nama, atau nomor HP lalu pilih)';cust.placeholder='mis. CUS-00012 atau halo sablon';wa.placeholder='Terisi otomatis dari customer terdaftar, atau ketik untuk customer baru';};
 pickList().catch(()=>{});
 const file=h('input',{id:'file',placeholder:'No file'}),up=h('input',{id:'upload',type:'file'}),dl=h('input',{id:'dl',type:'date'}),dlh=timeField('dlh'),eta=h('div',{class:'eta',role:'status'}),note=h('input',{id:'note'});
 const fileHint=h('p',{class:'small muted',style:'margin:0'},'Nama file terisi otomatis dari berkas yang dipilih. CS dan Operator memakai nomor order dari aplikasi untuk mencari file saat cetak. Tanpa berkas, tempel tautan Drive di kolom ini.');
 up.addEventListener('change',()=>{const f=up.files[0];file.value=f?f.name:'';file.readOnly=!!f;});
 const qtyInputs={},cells={};let cmInput,widthSel;
 const meterInput={get value(){return !cmInput||cmInput.value===''?'':String(Math.round(Number(cmInput.value))/100);}};
 const fabricSel=sel('Bahan kain',[['','Pilih kain'],...(S.fabrics||[]).map(k=>[k.code,k.code+' · '+k.name+' · bebas '+num(k.free)+' m'])],{id:'fabric',onchange:()=>stale()});
 const calc=h('div',{class:'small muted'});
 const filesIn=h('input',{id:'files',type:'number',min:1,step:1,inputmode:'numeric',oninput:()=>preview()}),filmCalc=h('div',{class:'small muted'});
 // Area print aktual (cm): yang memotong PET film. Area desain yang ditagihkan. Kosong = dihitung otomatis.
 const printIn=h('input',{id:'printcm',type:'number',min:1,step:1,inputmode:'numeric',oninput:()=>preview()}),printOn=()=>S.api>=17&&svc.value!=='sub';
 const printField=()=>printOn()?h('div',{class:'lin'},lab('Area print aktual (cm), kosong = otomatis',printIn),h('p',{class:'small muted'},'Panjang PET film yang terpotong, termasuk ruang kosong ±2 cm di tiap ujung. Tidak ditagihkan ke customer.')):null;
 // Perkiraan PET film: meter order + spasi antar file + ruang nama customer (angka di Pengaturan). Server menghitung ulang.
 const marginOn=()=>S.api>=15&&svc.value!=='sub';
 const filmText=m=>{if(!marginOn()||!(m>0))return '';const gap=S.settings.filmGapCm??2,nm=S.settings.filmNameCm??2,n=Number(filesIn.value)||(svc.value==='dtfr'?Object.values(qtyInputs).filter(i=>Number(i.value)>0).length||1:1),f=Math.round((m+(gap*n+nm)/100)*100)/100;printIn.placeholder=num(Math.round(f*100))+' (otomatis)';if(printOn()&&printIn.value!=='')return 'Area desain '+num(m*100)+' cm ditagihkan. Area print '+num(Number(printIn.value))+' cm memotong PET film'+(Number(printIn.value)<m*100?' (tidak boleh lebih kecil dari area desain).':'.');return 'PET film terpakai ±'+num(f)+' m ('+num(m)+' m + '+n+' file x '+num(gap)+' cm spasi + '+num(nm)+' cm nama customer).';};
 // Pratinjau saja; harga resmi dihitung server.
 const deadlineValue=()=>dl.value?dl.value+(dlh.value&&S.api>=2?' '+dlh.value:''):'';
 let checkNo=0;const stale=()=>{checkNo++;eta.replaceChildren();};
 const preview=()=>{stale();
  if(svc.value==='dtfr'){let t=0;for(const[k,d]of Object.entries(RETAIL)){const n=Math.floor(Number(qtyInputs[k].value)||0),price=d.p[n>0?tier(n):0];cells[k].main.textContent=money(price);cells[k].sub.textContent=money(n>0?price*n:0);t+=n>0?price*n:0;}sum.textContent=money(t);filmCalc.textContent=filmText(Object.entries(qtyInputs).reduce((a,[k,i])=>{const n=Math.floor(Number(i.value)||0);return a+(n>0?retailCm(RETAIL[k],n)/100:0);},0));return;}
  const cm=Number(cmInput.value)||0,m=cm/100,p=svc.value==='dtfm'?S.settings.priceDtf:S.settings[widthSel.value];
  calc.textContent=cm>0?num(cm)+' cm = '+num(m)+' meter'+(p?' x '+money(p)+' per meter = '+money(m*p):''):'Isi panjang dalam cm (100 cm = 1 meter).';
  sum.textContent=p?money(m*p):'Harga belum diatur';filmCalc.textContent=filmText(m);};
 dl.addEventListener('change',stale);dlh.addEventListener('change',stale);
 const filesBody=()=>({...(marginOn()&&filesIn.value!==''?{files:Number(filesIn.value)}:{}),...(printOn()&&printIn.value!==''?{print_m:Math.round(Number(printIn.value))/100}:{})});
 const sizeBody=()=>svc.value==='dtfr'?{qty:Object.fromEntries(Object.entries(qtyInputs).map(([k,i])=>[k,Number(i.value)||0])),...filesBody()}:svc.value==='dtfm'?{meter:Number(meterInput.value),...filesBody()}:{meter:Number(meterInput.value),width:svc.value==='sub'?widthSel.value:undefined,fabric_sku:svc.value==='sub'?fabricSel.value||undefined:undefined};
 const custName=()=>cust.value.trim();
 let setCap=()=>{};
 async function check(ev){const b=ev?.currentTarget;if(b){b.disabled=true;b.classList.add('wait');}const no=++checkNo,payload={service:svc.value,...sizeBody(),deadline:deadlineValue()||undefined};
  try{const r=await api('POST','/api/capacity/check',payload);if(no!==checkNo)return;
   const short=(r.materials||[]).filter(m=>m.free<m.need).map(m=>h('div',{class:'card notice'},h('b',{},'Stok '+MATERIAL[m.stage]+' kurang: '),'bebas '+num3(m.free)+' m, perlu '+num3(m.need)+' m.'));
   if(r.ready==null)return eta.replaceChildren(...short,h('div',{class:'card notice'},'Norma waktu layanan ini belum diatur, kapasitas tidak diperiksa.'));
   const aim=(r.byDeadline?'deadline ':'SLA standar ')+dt(r.target);
   eta.replaceChildren(...short,r.fits?h('div',{class:'card notice ok'},h('h3',{},'Kapasitas tersedia'),h('div',{},num(r.meter)+' m diperkirakan selesai '+dt(r.ready)+', sebelum '+aim+'.'),h('div',{class:'small muted'},'Sudah termasuk estimasi finishing. Berlaku bila diinput sekarang.'),r.film>r.meter?h('div',{class:'small'},'PET film terpakai ±'+num(r.film)+' m untuk '+r.files+' file (termasuk spasi dan nama customer).'):null)
    :h('div',{class:'card notice bad'},h('h3',{},'Jadwal penuh'),h('p',{},num(r.meter)+' m paling cepat selesai '+dt(r.ready)+', melewati '+aim+'.'),h('div',{class:'row'},
     h('button',{class:'pri',onclick:()=>{dl.value=r.suggest.slice(0,10);dlh.value=r.suggest.slice(11);check();}},'Customer setuju jadwal '+dt(dlTime(r.suggest))),
     h('button',{class:'d',onclick:ev2=>{const name=custName();if(!name)return toast('Isi nama customer dahulu.');act(ev2,()=>api('POST','/api/capacity/loss',{...payload,name}),'Tercatat sebagai Loss Sales: kapasitas penuh.');}},'Customer menolak, catat Loss Sales'))));
  }catch(e){oops(e);}finally{if(b){b.disabled=false;b.classList.remove('wait');}}}
 const draw=()=>{
  if(svc.value==='dtfr'){const rows=Object.entries(RETAIL).map(([k,d])=>{const q=h('input',{id:'q-'+k.replace(' ',''),type:'number',min:0,step:1,placeholder:'0',oninput:preview,'aria-label':'Qty '+k}),main=h('div',{},money(d.p[0])),subc=h('td',{class:'num'},money(0));qtyInputs[k]=q;cells[k]={main,sub:subc};
    return h('tr',{},h('td',{},h('b',{},k),h('div',{class:'small muted'},d.s)),h('td',{class:'num'},main,h('div',{class:'small muted'},d.p.map(money).join(' / '))),h('td',{},q),subc);});
   detail.replaceChildren(S.api>=15?h('div',{class:'lin'},lab('Jumlah file desain (kosong = jumlah ukuran)',filesIn),h('p',{class:'small muted'},'Dipakai untuk menghitung spasi antar file dan ruang nama customer di PET film.')):null,printField(),filmCalc,h('div',{class:'tw'},h('table',{class:'rt'},h('thead',{},h('tr',{},['Ukuran DTF','Harga per pcs','Qty','Sub total'].map(t=>h('th',{},t)))),h('tbody',{},rows))),h('p',{class:'small muted'},'Harga per pcs mengikuti jumlah per ukuran: 1-11 pcs, 12-36 pcs, atau 37 pcs ke atas (Panduan Ukuran DTF, update Oktober 2026). Baris kecil menunjukkan ketiga harga itu.'));}
  else{cmInput=h('input',{id:'cm',type:'number',min:1,step:1,inputmode:'numeric',placeholder:'mis. 50',oninput:preview});widthSel=h('select',{id:'width',onchange:preview},WIDTHS.map(([k,t])=>h('option',{value:k},t)));
   detail.replaceChildren(h('div',{class:'lin'},lab(svc.value==='dtfm'&&S.api>=17?'Area desain (cm), ditagihkan':'Panjang (cm)',cmInput),calc,svc.value==='dtfm'&&S.api>=15?[lab('Jumlah file desain',filesIn),printField(),filmCalc]:null,svc.value==='sub'?lab('Lebar kain',widthSel):null,svc.value==='sub'&&S.api>=6&&S.fabrics?.length?lab('Bahan kain',fabricSel):null));}
  filesIn.value='';printIn.value='';printIn.placeholder='otomatis';filesIn.placeholder=svc.value==='dtfr'?'otomatis':'1';filmCalc.textContent='';
  sum.textContent='Rp 0';calc.textContent='Isi panjang dalam cm (100 cm = 1 meter).';stale();};
 svc.addEventListener('change',draw);type.addEventListener('change',()=>{setSvcOptions();draw();});drawWho();draw();
 const send=ev=>act(ev,async()=>{
  const noFile=S.api>=23; // tanpa berkas: input order, lalu pelunasan
  if(!noFile&&!file.value.trim()&&!up.files.length)throw new Error('Pilih berkas, atau tempel tautan Drive di kolom Nama file.');
  if(dlh.value&&!dl.value)throw new Error('Isi tanggal deadline untuk jam tersebut.');
  if(svc.value==='sub'&&S.api>=6&&S.fabrics?.length&&!fabricSel.value)throw new Error('Pilih bahan kain.');
  if(!picked&&!cust.value.trim())throw new Error('Isi nama customer.');
  const body={request_key:requestKey,type:type.value,service:svc.value,source:src.value,deadline:deadlineValue()||undefined,note:note.value||undefined,
   ...(picked?{customer_code:picked.code}:{name:cust.value.trim(),wa:wa.value.trim()}),
   ...sizeBody()};
  if(!noFile){if(up.files.length)body.file_key=await upload('artwork',up.files[0]);
  body.file_ref=file.value.trim()||up.files[0].name;}
  let r;try{r=await api('POST','/api/orders',body);}catch(e){if(e.status===409&&/Kapasitas/.test(e.message)){setCap(true);check();}throw e;}newOrder=r.id;if(!picked)dropPickList();location.hash=mine?'toko':'cs';return r;},r=>'Order '+r.order_no+' tersimpan. Masuk antrian setelah lunas.');
 const capBody=hasCap()?h('div',{},h('div',{class:'row'},h('button',{type:'button',onclick:ev=>{setCap(true);check(ev);}},icon('search'),'Cek kapasitas')),eta,capTable('all')):null;
 const capBtn=hasCap()?h('button',{type:'button',class:'chev'+(capOpen?' open':''),'aria-expanded':capOpen?'true':'false','aria-label':'Buka atau tutup cek kapasitas'},icon('chev')):null;
 if(hasCap()){setCap=o=>{capOpen=o;capBody.hidden=!o;capBtn.classList.toggle('open',o);capBtn.setAttribute('aria-expanded',o?'true':'false');};capBtn.onclick=()=>setCap(!capOpen);capBody.hidden=!capOpen;}
 return[h('h1',{},'Input order'),h('p',{class:'muted'},(mine?'Masukkan order customer yang datang ke toko.':'Terima file (CDR, PDF, PNG transparan), ukuran, dan qty dari chat atau customer yang datang.')+' File sudah final dari CS, langsung masuk antrian setelah lunas.'),
 card(h('div',{class:'lin'},lab('Sales Type',type),lab('Sumber order',src),lab('Layanan',svc),h('div',{class:'combowrap'},nameLabel,found),who,clearBtn,lab('Nomor HP / WhatsApp',wa),
  h('div',{},h('h3',{style:'margin:4px 0 8px'},'Rincian'),detail,h('div',{class:'totalrow'},h('span',{},'Total'),sum)),
  S.api>=23?null:[lab('Pilih berkas (opsional, maks '+(SHEETS&&!(S.api>=14)?8:50)+' MB)',up),lab('Nama file',file),fileHint],
  h('div',{class:'row2'},lab('Tanggal deadline',dl),S.api>=2?lab('Jam deadline (24 jam, WITA)',dlh):null),lab('Catatan',note),
  h('p',{class:'small muted',style:'margin:0'},'Semua order wajib lunas sebelum dicetak. Setelah customer mengirim bukti transfer, CS menekan Konfirmasi lunas di menu Payment.'),
  h('div',{},h('button',{class:'pri',onclick:send},'Simpan dan kirim ke Operator')))),
 hasCap()?card(h('div',{style:'display:flex;align-items:center;justify-content:space-between;gap:12px'},h('h2',{style:'margin:0'},'Cek kapasitas'),capBtn),capBody):null];};

V.toko=()=>{const list=S.orders.filter(o=>role()==='store'?o.createdBy===me.code:o.source==='Toko').slice().reverse();
 return[h('h1',{},'Order'),h('p',{class:'muted'},'Status order yang dimasukkan dari toko.'),card(table([['Order',o=>h('span',{},o.id,h('br'),h('span',{class:'small muted'},o.customer))],['Rincian',itemsText],['Total',o=>money(o.total)],['Status',stTag],['Bayar',payTag],['Resi',resiBox]],list,'Belum ada order dari toko.'))];};

let cdb={q:'',status:'all',kind:'all',segment:'all',category:'',page:0,data:null,error:'',loading:false,key:'',picked:new Set(),edit:null},imp=null;
const cdbKey=()=>[cdb.q,cdb.status,cdb.kind,cdb.segment,cdb.category,cdb.page].join('|');
async function loadCustomers(){const key=cdbKey();cdb={...cdb,loading:true,error:'',key};
 try{const data=await api('POST','/api/customers/search',{q:cdb.q||undefined,status:cdb.status,kind:cdb.kind,segment:S.api>=18?cdb.segment:undefined,category:cdb.category||undefined,page:cdb.page});if(cdb.key!==key)return;cdb={...cdb,data,loading:false};}
 catch(e){if(cdb.key!==key)return;cdb={...cdb,data:null,loading:false,error:e.message};}
 if(location.hash==='#pelanggan')render();}
const reloadCustomers=()=>{cdb.key='';cdb.picked.clear();dropPickList();};
/** Teks bebas dari CSV ke nilai baku: Internal/Toko, External/Eksternal; Maklon/Retail; Meter/Ukuran. */
function custEnums(seg,sales,price){const l=v=>v.toLowerCase(),o={};seg=l(seg);sales=l(sales);price=l(price);
 if(/intern|toko/.test(seg))o.segment='internal';else if(/ekstern|extern|luar/.test(seg))o.segment='external';
 if(/maklon|b2b/.test(sales))o.sales_type='maklon';else if(/retail|ritel|eceran/.test(sales))o.sales_type='retail';
 if(/meter/.test(price))o.pricing='meter';else if(/ukuran|size|pcs/.test(price))o.pricing='ukuran';return o;}
/** CSV dengan tanda kutip; pemisah koma atau titik koma mengikuti baris judul. */
function parseCsv(text){text=text.replace(/^\ufeff/,'');const first=text.slice(0,text.indexOf('\n')),sep=first.split(';').length>first.split(',').length?';':',';const rows=[];let row=[],cell='',q=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(q){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else q=false;}else cell+=c;}else if(c==='"')q=true;else if(c===sep){row.push(cell);cell='';}else if(c==='\n'){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}else cell+=c;}
 if(cell||row.length){row.push(cell);rows.push(row);}return rows;}
const isoDate=v=>{let m=/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(v||''),y,mo,d;if(m){d=+m[1];mo=+m[2];y=+m[3];}else{m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v||'');if(!m)return;y=+m[1];mo=+m[2];d=+m[3];}if(y<1990||y>2100||mo<1||mo>12||d<1||d>31)return;return y+'-'+String(mo).padStart(2,'0')+'-'+String(d).padStart(2,'0');};
function readCustomers(text){const[head,...body]=parseCsv(text);if(!head)throw new Error('File kosong.');const names=head.map(x=>x.trim().toLowerCase());
 const col=(...a)=>names.findIndex(n=>a.includes(n)),c={code:col('kode','code','shipping code','kode customer'),name:col('name','nama','nama outlet'),email:col('email'),wa:col('phone','telepon','whatsapp','no hp','kontak'),city:col('city','kota'),address:col('address','alamat'),since:col('customer since','terdaftar'),last_visit:col('last visit','kunjungan terakhir'),visits:col('total # of orders','jumlah order'),spending:col('member spending','total belanja'),kind:col('tipe','type'),category:col('kategori','category'),segment:col('segmen','segment','internal/external','internal/eksternal','jenis customer'),sales_type:col('sales type','sales','tipe penjualan'),pricing:col('basis harga','pricing','hitung','harga per')};
 if(c.name<0)throw new Error('Kolom "Name" atau "Nama" tidak ditemukan.');
 let broken=0;const rows=[];
 for(const r of body){const get=k=>c[k]<0?'':(r[c[k]]||'').trim(),name=get('name').replace(/\s+/g,' ');if(!name)continue;
  let phone=get('wa').replace(/[\s().-]/g,'').replace(/^\+/,'');if(phone&&!/^\d{8,16}$/.test(phone)){broken++;phone='';}
  const num_=k=>{const v=get(k).replace(/[^\d]/g,'');return v?Number(v):undefined;},kind=get('kind').toUpperCase();
  const code=get('code').replace(/\s+/g,'').toUpperCase();
  rows.push({code:/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(code)?code:undefined,name:name.slice(0,150),wa:phone||undefined,email:get('email')||undefined,city:get('city')||undefined,address:get('address')||undefined,since:isoDate(get('since')),last_visit:isoDate(get('last_visit')),visits:num_('visits'),spending:num_('spending'),kind:kind==='B2B'||kind==='B2C'?kind:undefined,category:get('category')||undefined,...custEnums(get('segment'),get('sales_type'),get('pricing'))});}
 return{rows,broken};}
async function runImport(){const job=imp;job.busy=true;job.error='';render();
 try{while(job.done<job.rows.length){const r=await api('POST','/api/customers/bulk',{rows:job.rows.slice(job.done,job.done+400)});job.done+=Math.min(400,job.rows.length-job.done);job.added+=r.added;job.updated+=r.updated;if(location.hash==='#pelanggan')render();}reloadCustomers();toast('Impor selesai.');await load();}
 catch(e){job.error=e.message;}job.busy=false;if(location.hash==='#pelanggan')render();}
function importCard(){const file=h('input',{type:'file',accept:'.csv,text/csv','aria-label':'File customer CSV',onchange:async e=>{const f=e.target.files[0];if(!f)return;try{imp={...readCustomers(await f.text()),file:f.name,done:0,added:0,updated:0,busy:false,error:''};}catch(x){imp=null;toast(x.message);}render();}});
 return card(h('h2',{},'Impor database (CSV)'),h('p',{class:'small muted'},'Nama atau kode yang sama diperbarui, tidak digandakan. Kolom: Kode (opsional, kosong = CUS otomatis), Name, Email, Phone, Address, City, Customer Since, Last Visit, Total # of orders, Member Spending (opsional: Tipe, Kategori, Segmen berisi Internal atau External, Sales Type berisi Maklon atau Retail, Basis Harga berisi Meter atau Ukuran).'),file,
  imp?[h('p',{class:'mt'},h('b',{},imp.file+': '+imp.rows.length+' customer terbaca.')),imp.broken?h('div',{class:'card notice bad'},h('b',{},imp.broken+' nomor telepon rusak'),' (tertulis seperti 6,29E+12 karena file disimpan ulang dari Excel). Nomor itu dikosongkan. Ekspor ulang dengan kolom Phone berformat Teks, lalu impor lagi untuk melengkapinya.'):null,
   imp.done||imp.busy?h('p',{role:'status'},imp.busy?h('span',{class:'spin'}):'',' '+imp.done+' dari '+imp.rows.length+' diproses · '+imp.added+' baru, '+imp.updated+' diperbarui'):null,imp.error?h('p',{class:'err',role:'alert'},imp.error):null,
   imp.done<imp.rows.length?h('button',{class:'pri mt',disabled:imp.busy,onclick:runImport},imp.done?'Lanjutkan impor':'Mulai impor'):h('span',{class:'tag ok'},'Selesai')]:null);}
const ageTag=c=>h('span',{class:'tag '+(c.active?'ok':'bad')},c.active?'Aktif':'Tidak aktif');
function editCustomer(c){const name=h('input',{value:c.name}),wa_=h('input',{value:c.wa||''}),city=h('input',{value:c.city||''}),kind=sel('Tipe',[['','Belum diisi'],['B2B','B2B'],['B2C','B2C']],{value:c.kind||''}),cat=h('input',{value:c.category||'',list:'kategori'});
 const seg=sel('Segmen',[['','Belum diisi (External)'],['internal',SEGMENT.internal],['external',SEGMENT.external]],{value:c.segment||''}),sales=sel('Sales type',[['','Belum diisi'],['maklon','Maklon'],['retail','Retail']],{value:c.sales_type||''}),price=sel('Basis harga',[['','Belum diisi'],['meter','Per meter'],['ukuran','Per ukuran']],{value:c.pricing||''}),v18=S.api>=18;
 return card(h('h2',{},'Ubah '+c.code),h('div',{class:'f'},lab('Nama',name),lab('Nomor WhatsApp',wa_),lab('Kota',city),lab('Tipe',kind),lab('Kategori',cat),v18?[lab('Segmen',seg),lab('Sales type',sales),lab('Basis harga',price)]:null),h('p',{class:'small muted mt'},[c.email,c.address,c.since?'Terdaftar '+c.since:'',c.visits!=null?c.visits+' order di sistem lama':'',c.spending?'Belanja '+money(c.spending):''].filter(Boolean).join(' · ')),
  h('div',{class:'row'},h('button',{class:'pri',onclick:ev=>act(ev,async()=>{await api('POST','/api/customers/update',{ids:[c.id],name:name.value,wa:wa_.value,city:city.value,kind:kind.value,category:cat.value,...(v18?{segment:seg.value,sales_type:sales.value,pricing:price.value}:{})});cdb.edit=null;reloadCustomers();},'Customer disimpan.')},'Simpan'),h('button',{onclick:()=>{cdb.edit=null;render();}},'Batal'),is()?h('button',{class:'d',onclick:ev=>{if(confirm('Hapus '+c.name+'?'))act(ev,async()=>{await api('DELETE','/api/manage/customers/'+c.id);cdb.edit=null;reloadCustomers();},'Customer dihapus.');}},'Hapus'):null));}
V.pelanggan=()=>{const head=h('div',{},h('h1',{},'Database Customer'),h('p',{class:'muted'},'Customer B2B dan B2C, internal (toko) dan external. Aktif bila ada kunjungan atau order dalam 1 tahun terakhir.'));
 if(!(S.api>=11))return[head,card(h('p',{},'Database customer aktif setelah Code.gs diperbarui.'))];
 if(cdb.key!==cdbKey())loadCustomers();
 const d=cdb.data,edit=is('crm','cs','spv'),go=()=>{cdb.q=q.value.trim();cdb.page=0;cdb.picked.clear();render();};
 const q=h('input',{value:cdb.q,placeholder:'Nama, ID, atau nomor','aria-label':'Cari customer',style:'max-width:260px',onkeydown:e=>{if(e.key==='Enter')go();}});
 const pick=(key,label,options)=>sel(label,options,{value:cdb[key],onchange:e=>{cdb[key]=e.target.value;cdb.page=0;cdb.picked.clear();render();}});
 const v18=S.api>=18,bulkSeg=sel('Segmen massal',[['keep','Segmen: tidak diubah'],['internal',SEGMENT.internal],['external',SEGMENT.external]]),bulkSales=sel('Sales type massal',[['keep','Sales type: tidak diubah'],['maklon','Maklon'],['retail','Retail']]),bulkPrice=sel('Basis harga massal',[['keep','Basis harga: tidak diubah'],['meter','Per meter'],['ukuran','Per ukuran']]);
 const bulkKind=sel('Tipe massal',[['keep','Tipe: tidak diubah'],['B2B','B2B'],['B2C','B2C']]),bulkCat=h('input',{placeholder:'Kategori untuk yang dipilih',list:'kategori','aria-label':'Kategori massal',style:'max-width:240px'});
 const count=h('b',{},cdb.picked.size+' dipilih');
 return[head,d?h('div',{class:'metrics mt'},metric('Total customer',num(d.summary.total)),metric('Aktif',num(d.summary.active)),metric('Tidak aktif',num(d.summary.total-d.summary.active)),metric('B2B',num(d.summary.b2b)),metric('B2C',num(d.summary.b2c)),d.summary.internal!=null?metric('Internal (toko)',num(d.summary.internal)):null,metric('Tanpa nomor',num(d.summary.nophone))):null,
  is('crm','spv')?importCard():null,h('datalist',{id:'kategori'},(d?.categories||[]).map(x=>h('option',{value:x}))),
  cdb.edit?editCustomer(cdb.edit):null,
  card(h('div',{class:'row'},q,h('button',{class:'pri',onclick:go},icon('search'),'Cari'),pick('status','Status',[['all','Semua status'],['active','Aktif'],['inactive','Tidak aktif']]),pick('kind','Tipe',[['all','Semua tipe'],['B2B','B2B'],['B2C','B2C'],['none','Belum diisi']]),v18?pick('segment','Segmen',[['all','Internal dan external'],['internal','Internal (toko)'],['external','External']]):null,pick('category','Kategori',[['','Semua kategori'],...(d?.categories||[]).map(x=>[x,x])])),
   cdb.loading?spinner('Mencari…'):cdb.error?h('div',{},h('p',{class:'err',role:'alert'},cdb.error),h('button',{onclick:()=>{cdb.key='';render();}},'Coba Lagi')):d?[
    edit?h('div',{class:'row mt'},h('button',{onclick:()=>{const all=d.rows.every(c=>cdb.picked.has(c.id));d.rows.forEach(c=>all?cdb.picked.delete(c.id):cdb.picked.add(c.id));render();}},'Pilih semua di halaman ini'),count,bulkKind,v18?[bulkSeg,bulkSales,bulkPrice]:null,bulkCat,h('button',{onclick:ev=>{if(!cdb.picked.size)return toast('Pilih customer dahulu.');const body={ids:[...cdb.picked]};if(bulkKind.value!=='keep')body.kind=bulkKind.value;if(v18){if(bulkSeg.value!=='keep')body.segment=bulkSeg.value;if(bulkSales.value!=='keep')body.sales_type=bulkSales.value;if(bulkPrice.value!=='keep')body.pricing=bulkPrice.value;}if(bulkCat.value.trim())body.category=bulkCat.value.trim();if(Object.keys(body).length===1)return toast('Isi tipe, segmen, sales type, basis harga, atau kategori.');act(ev,async()=>{await api('POST','/api/customers/update',body);reloadCustomers();},body.ids.length+' customer diperbarui.');}},'Terapkan')):null,
    table([...(edit?[['Pilih',c=>h('input',{type:'checkbox','aria-label':'Pilih '+c.name,checked:cdb.picked.has(c.id),onchange:e=>{e.target.checked?cdb.picked.add(c.id):cdb.picked.delete(c.id);count.textContent=cdb.picked.size+' dipilih';}})]]:[]),['ID',c=>c.code],['Nama',c=>h('b',{},c.name)],['Tipe',c=>c.kind||'-'],...(v18?[['Segmen',c=>c.segment==='internal'?h('span',{class:'tag ok'},'Internal'):'External'],['Sales',c=>[c.sales_type?SALES[c.sales_type]:'-',c.pricing?PRICING[c.pricing].toLowerCase():''].filter(Boolean).join(', ')]]:[]),['Kategori',c=>c.category||'-'],['WhatsApp',c=>c.wa||h('span',{class:'tag warn'},'Belum ada')],['Kota',c=>c.city||'-'],['Kunjungan terakhir',c=>c.last_visit||c.since||'-'],['Status',ageTag],...(edit?[['Aksi',c=>h('button',{onclick:()=>{cdb.edit=c;render();scrollTo(0,0);}},'Ubah')]]:[])],d.rows,'Tidak ada customer.'),
    h('div',{class:'row mt'},h('button',{disabled:d.page===0,onclick:()=>{cdb.page--;cdb.picked.clear();render();}},'Sebelumnya'),h('span',{},'Halaman '+(d.page+1)+' dari '+Math.max(1,Math.ceil(d.total/d.size))+' · '+num(d.total)+' customer'),h('button',{disabled:(d.page+1)*d.size>=d.total,onclick:()=>{cdb.page++;cdb.picked.clear();render();}},'Berikutnya'))]:null)];};

// ---------- Kelola Data (master) ----------
const del=(path,question,msg)=>ev=>{if(confirm(question+' Tindakan ini tidak dapat dibatalkan.'))act(ev,()=>api('DELETE',path),msg);};
let dataTab='order',editId=null;
function editOrder(o){const f=(v,a)=>h('input',{value:v??'','aria-label':a}),name=f(o.customer,'Nama customer'),wa=f(o.wa,'WhatsApp'),file=f(o.file,'File'),note=f(o.note,'Catatan'),dl=h('input',{type:'date',value:(o.deadline??'').slice(0,10)}),dlh=h('input',{type:'time',value:(o.deadline??'').slice(11)});
 const st=sel('Status',Object.entries(STATUS).filter(([k])=>o.service==='dtf'||k!=='curing').map(([k,v])=>[k,v[0]]),{value:o.status});
 const stage=sel('Tahap mesin',(o.service==='dtf'?['dtf']:['subp','cal']).map(m=>[m,MACHINES[m].n]),{value:o.stage});
 return card(h('h2',{},'Ubah '+o.id),h('div',{class:'f'},lab('Nama customer',name),lab('WhatsApp',wa),lab('Nama file / tautan',file),lab('Catatan',note),lab('Tanggal deadline',dl),S.api>=2?lab('Jam deadline (WITA)',dlh):null,lab('Status',st),lab('Tahap mesin',stage)),h('p',{class:'small muted'},'Jumlah dan harga tidak diubah di sini. Bila salah, hapus order lalu input ulang.'),
  h('div',{class:'row mt'},h('button',{class:'pri',onclick:ev=>act(ev,async()=>{await api('PATCH','/api/manage/orders/'+o.dbId,{customer_name:name.value,wa:wa.value,file_ref:file.value,note:note.value,deadline:dl.value?dl.value+(dlh.value&&S.api>=2?' '+dlh.value:''):'',status:st.value,stage:stage.value});editId=null;},'Order diubah.')},'Simpan perubahan'),h('button',{onclick:()=>{editId=null;render();}},'Batal')));}
V.data=()=>{const tabs=[['order','Order'],['bayar','Payment'],['pelanggan','Pelanggan'],['qc','QC pagi'],['log','Loss & Log QC'],['stok','Roll stok'],['reset','Bersihkan data']];
 const body={
  order:()=>{const o=S.orders.find(x=>x.dbId===editId);return[o?editOrder(o):null,card(table([['Order',x=>x.id],['Customer',x=>x.customer],['Total',x=>money(x.total)],['Status',stTag],['Aksi',x=>h('div',{class:'row'},h('button',{onclick:()=>{editId=x.dbId;render();scrollTo(0,0);}},'Ubah'),h('button',{class:'d',onclick:del('/api/manage/orders/'+x.dbId,'Hapus order '+x.id+' beserta pembayaran, log, dan pemakaian bahannya?','Order dihapus.')},'Hapus'))]],S.orders.slice().reverse()))];},
  bayar:()=>card(h('p',{class:'small muted'},'Menghapus pembayaran tidak mengubah status order. Sesuaikan status lewat tab Order bila perlu.'),table([['Waktu',x=>dt(x.p.at)],['Order',x=>x.o.id],['Nominal',x=>money(x.p.amount)],['Metode',x=>x.p.method],['Aksi',x=>h('button',{class:'d',onclick:del('/api/manage/payments/'+x.p.id,'Hapus pembayaran '+money(x.p.amount)+' pada '+x.o.id+'?','Pembayaran dihapus.')},'Hapus')]],S.orders.flatMap(o=>o.pay.map(p=>({o,p}))).sort((a,b)=>b.p.at-a.p.at))),
  pelanggan:()=>card(h('p',{},'Ubah dan hapus customer dilakukan di menu Database Customer.'),h('a',{class:'btn pri',href:'#pelanggan'},'Buka Database Customer')),
  qc:()=>card(table([['Waktu',r=>dt(r.at)],['Mesin',r=>MACHINES[r.machine].n],['Status',r=>QC_STATE[r.status][0]],['Aksi',r=>h('button',{class:'d',onclick:del('/api/manage/qc/'+r.id,'Hapus laporan QC ini?','Laporan QC dihapus.')},'Hapus')]],S.qcReports.slice().reverse())),
  log:()=>card(table([['Waktu',l=>dt(l.at)],['Order',l=>l.id],['Jenis',l=>l.type],['Alasan',l=>l.reason],['Aksi',l=>h('button',{class:'d',onclick:del('/api/manage/logs/'+l.logId,'Hapus catatan ini?','Catatan dihapus.')},'Hapus')]],S.loss)),
  stok:()=>card(h('p',{class:'small muted'},'Hapus roll yang salah input saat simulasi, beserta riwayatnya. Untuk pemakaian dan opname harian gunakan SKU & Inventory.'),table([['ID roll',l=>l.lot],['SKU',l=>l.sku],['Sisa',l=>num(l.left)],['Status',l=>l.status],['Aksi',l=>h('button',{class:'d',onclick:del('/api/manage/lots/'+l.lot,'Hapus roll '+l.lot+' beserta riwayatnya?','Roll dihapus.')},'Hapus')]],S.lots||[],'Belum ada roll.')),
  reset:()=>{const word=h('input',{'aria-label':'Konfirmasi',placeholder:'ketik HAPUS SEMUA',style:'max-width:240px'}),cust=h('input',{type:'checkbox'});
   return card(h('h2',{},'Bersihkan data simulasi'),h('p',{},'Menghapus semua order, pembayaran, log, QC pagi, roll stok beserta riwayatnya, dan catatan file. Akun, harga, hak akses, daftar SKU, dan bin tetap. Tidak dapat dibatalkan.'),h('label',{class:'row'},cust,'Hapus juga daftar pelanggan'),h('div',{class:'row mt'},word,h('button',{class:'d',onclick:ev=>{if(word.value!=='HAPUS SEMUA')return toast('Ketik HAPUS SEMUA untuk melanjutkan.');act(ev,()=>api('POST','/api/manage/reset',{confirm:word.value,customers:cust.checked}),'Data simulasi sudah dibersihkan.');}},'Bersihkan sekarang')));}
 };
 return[h('h1',{},'Kelola data'),h('p',{class:'muted'},'Khusus Master Akun. Setiap perubahan tercatat di audit log.'),h('div',{class:'row'},tabs.map(([k,t])=>h('button',{class:dataTab===k?'pri':'',onclick:()=>{dataTab=k;editId=null;render();}},t))),body[dataTab]()];};

let trackArg='';
V.lacak=()=>{const out=h('div'),box=h('input',{id:'code',value:trackArg,style:'max-width:300px','aria-label':'Nomor resi',placeholder:'RS-XXXXX-XXXXX'});
 const show=async()=>{const c=box.value.trim().split('/').pop();if(!c)return;try{const d=await api('GET','/api/public/track/'+encodeURIComponent(c));
  const keys=['bayar','antrian','produksi','qc','packing','siap','selesai'],i=keys.indexOf(d.status==='revisi'||d.status==='cek'?'bayar':d.status==='curing'?'produksi':d.status);
  out.replaceChildren(card(h('h2',{},itemsText(d)),h('div',{class:'row'},svcTag(d.service),h('span',{class:'tag '+STATUS[d.status][1]},STATUS[d.status][0])),h('ol',{class:'steps'},keys.map((k,j)=>h('li',{class:j<i?'done':j===i?'on':''},STATUS[k][0]))),['antrian','produksi','curing'].includes(d.status)?h('p',{},'Perkiraan selesai tahap ini: '+dt(d.estimate)):null));}
  catch(e){out.replaceChildren(card(h('p',{},e.message)));}};
 if(trackArg)show();
 return[h('h1',{},'Tracking'),card(h('div',{class:'row'},box,h('button',{class:'pri',onclick:show},'Cek status')),h('p',{class:'small muted'},'Resi dikirim CS lewat chat. Halaman ini tidak menampilkan nama, nomor telepon, harga, atau catatan internal.')),out];};

const kpi=(t,v,s)=>card(h('div',{class:'small muted'},t),h('div',{class:'kpi'},v),h('div',{class:'small muted'},s));
const live=()=>S.orders.filter(o=>o.status!=='ditolak');
const sumOf=(list,fn)=>list.reduce((a,o)=>a+(fn(o)||0),0);
const count=(...st)=>S.orders.filter(o=>st.includes(o.status)).length;
// Dashboard: periode menyaring menurut tanggal order diinput (dan tanggal loss sales).
const PERIODS=[['all','Semua periode'],['1','Hari ini'],['7','7 hari terakhir'],['30','30 hari terakhir']];
let period='all',dashSvc='all';
function since(){if(period==='all')return 0;const off=S.calendar.offsetMin*60000,D=864e5;return Math.floor((Date.now()+off)/D)*D-off-(Number(period)-1)*D;}
// Kartu mengarah ke menu pertama dalam daftar yang boleh dibuka peran ini.
const openTo=(pages,svc)=>{const p=(pages||[]).find(x=>allowed().includes(x));return p?{href:'#'+p,onclick:()=>{if(svc)prodSvc=svc;}}:null;};
const stat=(ic,t,v,s,pages,svc)=>{const go=openTo(pages,svc);return h(go?'a':'div',{class:'stat',...go},h('span',{class:'ico'},icon(ic)),h('div',{},h('div',{class:'st'},t),h('div',{class:'kpi'+(String(v).length>12?' xl':String(v).length>8?' l':'')},v),h('div',{class:'small muted'},s)));};
const svcTabs=(value,set)=>h('div',{class:'tabs'},[['all','Semua'],['dtf','DTF'],['sub','Sublimasi']].map(([k,t])=>h('button',{'aria-pressed':String(value===k),onclick:()=>{set(k);render();}},t)));
// Estimasi order baru: kapan mesin kosong dan kapan order 10 m selesai, dari jadwal di server.
function nextSlot(svc,meters){const pct=S.settings.capPct||90,fin=((svc==='dtf'?S.settings.finDtf:S.settings.finSub)||0)+(svc==='dtf'&&S.api>=24?(S.settings.cureDtf??10):0),chain=svc==='dtf'?['dtf']:['subp','cal'],slots=S.capacity?.slots||[];let prev=Date.now(),first=null;
 for(const m of chain){const n=S.settings[MACHINES[m].norm];if(!n)return null;const last=Math.max(Date.now(),...slots.filter(x=>x.machine===m).map(x=>x.end)),start=addWork(Math.max(last,prev),0);if(first===null)first=start;prev=addWork(start,meters*n*100/pct);}
 return{start:first,end:addWork(prev,fin*60)};}
// PET film terpakai (meter order + spasi antar file + nama customer) ditampilkan bila lebih panjang dari meter order.
const filmNote=o=>o.service==='dtf'&&!o.reworkM&&o.filmM>o.meter?' · film '+num(o.filmM)+' m':'';
const detailText=o=>(o.type==='retail'&&o.service==='dtf'?itemsText(o):num(meterOf(o))+' m')+filmNote(o);
// Jam saja bila hari ini, selain itu hari singkat + jam (mis. Sen 09.00).
const shortTime=t=>{const day=x=>new Date(x).toLocaleDateString('id-ID',{timeZone:'Asia/Makassar'});return day(t)===day(Date.now())?hm(t):new Date(t).toLocaleDateString('id-ID',{timeZone:'Asia/Makassar',weekday:'short'})+' '+hm(t);};
const hm=t=>new Date(t).toLocaleTimeString('id-ID',{timeZone:'Asia/Makassar',hour:'2-digit',minute:'2-digit',hour12:false}).replace(':','.');
// Cetak Goods Issue: jendela cetak sederhana; simpan sebagai PDF lewat dialog cetak browser.
function printGI(o){const w=window.open('','_blank');if(!w)return toast('Izinkan pop-up untuk mencetak Goods Issue.');
 const e=s=>String(s??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])),row=(k,v)=>'<tr><th>'+e(k)+'</th><td>'+e(v)+'</td></tr>';
 w.document.write('<!doctype html><html lang="id"><head><meta charset="utf-8"><title>'+e(o.giNo)+'</title><style>@page{size:A5 landscape;margin:12mm}body{font:13px/1.5 Arial,sans-serif;color:#111}h1{font-size:20px;margin:0}h2{font-size:15px;margin:2px 0 14px;color:#555;font-weight:400}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #ddd;vertical-align:top}th{width:28%;color:#555;font-weight:600}.sig{display:flex;gap:40px;margin-top:34px}.sig div{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}</style></head><body><h1>GOODS ISSUE</h1><h2>Tigalapan Grafika Print Hub</h2><table>'
  +row('No. Goods Issue',o.giNo)+row('Tanggal serah terima',o.handed?dt(o.handed):'-')+row('No. order',o.id)+row('Customer',o.customer)+row('Layanan',o.service==='dtf'?'DTF':'Sublim')+row('Rincian',itemsText(o))+row('Total meter',num(meterOf(o))+' m')+row('Diambil di',o.store==='-'?'Workshop Tigalapan Grafika':o.store)+row('Penerima',o.receiver)
  +'</table><div class="sig"><div>Penyerah (Tigalapan Grafika)</div><div>Penerima</div></div></body></html>');
w.document.close();w.focus();setTimeout(()=>w.print(),300);}
V.dashboard=()=>{const from=since(),orders=S.orders.filter(o=>o.created>=from),n=(...st)=>orders.filter(o=>st.includes(o.status)).length;
 const open=orders.filter(o=>!['selesai','ditolak'].includes(o.status)),low=S.skus.filter(k=>(k.min>0&&k.stock<=k.min)||['ajukan','kosong'].includes(reorderOf(k))),loss=S.loss.filter(l=>l.count&&l.at>=from).reduce((a,l)=>a+(l.value||0),0);
 const queued=m=>queueOf(m).filter(o=>o.created>=from),dtf=queued('dtf'),sub=queued('subp').concat(queued('cal')),est=estimates();
 const rows=dtf.concat(sub).filter(o=>dashSvc==='all'||o.service===dashSvc);
 const flow=(svc,title)=>{const list=orders.filter(o=>o.service===svc),c=(...st)=>list.filter(o=>st.includes(o.status)).length,run=m=>list.filter(o=>o.stage===m&&['antrian','produksi','curing'].includes(o.status)).length;
  const steps=[['Pelunasan','Menunggu CS mengonfirmasi lunas.',c('cek','revisi','bayar'),['bayar','cs']],
   ...(svc==='dtf'?[['Cetak','Antrian dan cetak film.',run('dtf'),['produksi']]]:[['Print','Antrian dan cetak kertas sublim.',run('subp'),['produksi']],['Press','Antrian dan press ke kain.',run('cal'),['produksi']]]),
   ['QC dan kemas','Pemeriksaan hasil dan pengemasan.',c('qc','packing'),['qc']],['Siap kirim','Siap diserahkan ke pelanggan.',c('siap'),['serah','toko']]];
  return card(h('div',{class:'row'},h('h2',{},title),svcTag(svc)),h('ol',{class:'flow'},steps.map(([t,d,count,pages],i)=>{const go=openTo(pages,svc);return h('li',{},h(go?'a':'div',{class:'step',...go},h('span',{class:'no'},i+1),h('span',{class:'tx'},h('b',{},t),h('span',{class:'small muted'},d)),h('span',{class:'cnt'+(count?' on':'')},count)));})));};
 return[h('div',{class:'head'},h('div',{},h('h1',{},'Dashboard Tigalapan Grafika'),h('p',{class:'muted'},'Ringkasan operasional DTF & Sublimasi')),
   h('div',{class:'row'},themeBtn('top'),sel('Periode order',PERIODS,{value:period,onchange:e=>{period=e.target.value;render();}}),allowed().includes('input')?h('a',{class:'btn pri big',href:'#input'},icon('plus'),'Input Order'):null)),
  period==='all'?null:h('p',{class:'small muted'},'Angka mencakup order yang diinput dalam periode terpilih. Stok perlu pengajuan selalu kondisi saat ini.'),
  reorderNotice(S.skus),
  h('div',{class:'stats'},(()=>{const go=openTo(['papan']),r={dtf:nextSlot('dtf',10),sub:nextSlot('sub',10)};
   // Ringkas: jam mesin bebas per layanan, tanpa keterangan. Detail (order 10 m selesai) ada di tooltip dan Capacity Board.
   const line=svc=>h('div',{class:'nx'},h('span',{class:'small muted'},svc==='dtf'?'DTF':'Sublim'),h('b',{},r[svc]?shortTime(r[svc].start):'-'));
   const tip=['dtf','sub'].map(svc=>(svc==='dtf'?'DTF':'Sublim')+': '+(r[svc]?'mesin bebas '+dt(r[svc].start)+', order 10 m selesai ±'+dt(r[svc].end):'norma waktu belum diatur')).join('\n');
   return h(go?'a':'div',{class:'stat nextslot',title:tip,...go},h('span',{class:'ico'},icon('clock')),h('div',{},h('div',{class:'st'},'Estimasi order berikutnya'),h('div',{class:'nxs'},line('dtf'),line('sub'))));})(),
      stat('layers','Antrian DTF',num(sumOf(dtf,meterOf))+' m',dtf.length+' order di antrian produksi.',['produksi'],'dtf'),stat('layers','Antrian Sublim',num(sumOf(sub,meterOf))+' m',sub.length+' order, print dan press.',['produksi'],'sub'),
   stat('wallet','Menunggu pelunasan',n('cek','revisi','bayar'),'Belum boleh diproses.',['bayar','cs']),stat('box','QC dan kemas',n('qc','packing'),'Order dalam proses QC dan pengemasan.',['qc']),
   stat('truck','Siap kirim',n('siap'),'Order siap diserahkan.',['serah','toko']),stat('coins','Nilai order berjalan',money(sumOf(open,o=>o.total)),'Belum tentu sudah dibayar.',['laporan','bayar']),
   stat('trend','Loss sales',money(loss),'Double input tidak dihitung.',['loss']),stat('alert','Stok perlu pengajuan',low.length,low.map(x=>x.code).join(', ')||'Semua aman.',['stok'])),
  capCards(),
  h('div',{class:'flows'},flow('dtf','Alur DTF'),flow('sub','Alur Sublim')),
  card(h('h2',{},'Antrian Produksi'),svcTabs(dashSvc,k=>dashSvc=k),
   rows.length?table([['No. Order',o=>o.id],['Pelanggan',o=>o.customer],['Layanan',o=>svcTag(o.service)],['Rincian',detailText],['Status',stTag],['Perkiraan selesai',o=>est[o.id]?dt(est[o.id]):'Norma belum diatur'],['Deadline',o=>o.deadline?h('span',{},dlText(o.deadline),' ',lateTag(o,est[o.id])):'-']],rows)
    :h('div',{class:'state'},h('span',{class:'ico plain'},icon('layers')),h('h3',{},'Belum ada antrian produksi'),h('p',{class:'muted'},'Order yang siap diproses akan tampil di sini.'))),
  (()=>{const done=orders.filter(o=>o.status==='selesai').sort((a,b)=>(b.handed||b.created)-(a.handed||a.created));return card(h('div',{class:'row'},h('h2',{},'Order selesai'),h('span',{class:'tag ok'},done.length+' order · '+num(sumOf(done,meterOf))+' m')),done.length?table([['No. Order',o=>o.id+(o.giNo?' · '+o.giNo:'')],['Pelanggan',o=>o.customer],['Layanan',o=>svcTag(o.service)],['Rincian',detailText],['Selesai',o=>o.handed?dt(o.handed):'-']],done.slice(0,50)):h('p',{class:'muted'},'Belum ada order selesai pada periode ini.'));})()];};

// ---------- Analysis: rekap per periode dari server, dibandingkan periode sebelumnya ----------
const ANA_PERIODS=[['day','Daily'],['week','Weekly'],['month','Monthly'],['year','Yearly']];
let ana={period:'day',date:'',data:null,error:'',loading:false,key:''};
async function loadAnalysis(){const key=ana.period+ana.date;ana={...ana,loading:true,error:'',key};
 try{const data=await api('POST','/api/analytics',{period:ana.period,date:ana.date});if(ana.key!==key)return;ana={...ana,data,loading:false};}
 catch(e){if(ana.key!==key)return;ana={...ana,data:null,loading:false,error:e.message};}
 if(location.hash==='#analysis')render();}
const anaRange=(a,b)=>a===b?dayText(a)+' '+a.slice(0,4):dayText(a)+' - '+dayText(b)+' '+b.slice(0,4);
function delta(now,before,goodUp=true){if(now==null||before==null)return null;if(!before)return h('span',{class:'small muted'},now?'periode lalu 0':'sama');
 const d=Math.round((now-before)/before*1000)/10;if(!d)return h('span',{class:'small muted'},'sama');
 return h('span',{class:'small '+((d>0)===goodUp?'up':'down')},(d>0?'▲ ':'▼ ')+num(Math.abs(d))+'% dari periode lalu');}
const pctText=v=>v==null?'Belum ada data':num(v)+'%';
const targetTag=(v,ok,label)=>v==null?null:h('span',{class:'tag '+(ok?'ok':'bad')},label);
const metric=(title,value,...extra)=>h('div',{class:'metric'},h('div',{class:'small muted'},title),h('div',{class:'kpi'+(String(value).length>11?' l':'')},value),extra);
const SALES_NAME={dtf:'DTF',sub:'Sublim',retail:'Retail',maklon:'B2B Maklon'};
// ---------- Grafik (SVG sendiri, tanpa pustaka) ----------
const compact=n=>n>=1e9?num(n/1e9)+' M':n>=1e6?num(n/1e6)+' jt':n>=1e3?num(n/1e3)+' rb':num(n);
const bucketName=(k,long)=>k.length===7?new Date(k+'-15T12:00:00+08:00').toLocaleDateString('id-ID',{month:long?'long':'short',...(long?{year:'numeric'}:{})}):new Date(k+'T12:00:00+08:00').toLocaleDateString('id-ID',long?{weekday:'long',day:'numeric',month:'long'}:{day:'numeric',month:'numeric'});
function niceMax(v){if(!(v>0))return 4;const p=10**Math.floor(Math.log10(v/4)),s=[1,2,2.5,5,10].find(x=>x*p*4>=v)||10;return s*p*4;}
const S_NS='http://www.w3.org/2000/svg';
function se(tag,attrs,...kids){const e=document.createElementNS(S_NS,tag);for(const[k,v]of Object.entries(attrs||{}))e.setAttribute(k,v);for(const c of kids)e.append(c);return e;}
// Batang dengan ujung data membulat dan alas rata.
const barPath=(x,y,w,hh,r)=>{r=Math.min(r,w/2,hh);return'M'+x+' '+(y+hh)+'V'+(y+r)+'q0 '+-r+' '+r+' '+-r+'H'+(x+w-r)+'q'+r+' 0 '+r+' '+r+'V'+(y+hh)+'Z';};
/** Grafik batang per waktu. series: [{key,name,cls}], stacked menumpuk, selain itu berdampingan. Satu sumbu. */
function columnChart(rows,series,{stacked=false,format=num,axis=compact,label,name=bucketName}){
 const tip=h('div',{class:'ctip',hidden:true}),plot=h('div',{class:'plot'}),box=h('div',{class:'chart'},h('div',{class:'legend'},series.map(s=>h('span',{},h('i',{class:s.cls}),s.name))),plot,tip);
 const total=r=>stacked?series.reduce((a,s)=>a+r[s.key],0):Math.max(...series.map(s=>r[s.key]));
 let drawn=0;
 function draw(){const W=Math.floor(plot.clientWidth)||640;if(W===drawn)return;drawn=W;
  const H=220,L=54,B=24,T=8,max=niceMax(Math.max(0,...rows.map(total))),y=v=>T+(H-T-B)*(1-v/max),step=(W-L-4)/rows.length;
  const svg=se('svg',{width:W,height:H,viewBox:'0 0 '+W+' '+H,role:'img','aria-label':label});
  for(let i=0;i<=4;i++){const v=max*i/4,yy=y(v);svg.append(se('line',{x1:L,x2:W-2,y1:yy,y2:yy,class:i?'grid-line':'base-line'}),se('text',{x:L-8,y:yy+4,'text-anchor':'end'},axis(v)));}
  const every=Math.max(1,Math.ceil(40/step));
  rows.forEach((r,i)=>{const x=L+i*step,gap=Math.min(8,step*.25),inner=Math.max(2,step-gap);
   if(stacked){let acc=0;const parts=series.filter(s=>r[s.key]>0);parts.forEach((s,j)=>{const w=Math.min(24,inner),y1=y(acc+r[s.key]),y0=y(acc)-(j?2:0),hh=Math.max(1,y0-y1);svg.append(se('path',{d:barPath(x+(step-w)/2,y1,w,hh,j===parts.length-1?4:0),class:s.cls}));acc+=r[s.key];});}
   else{const w=Math.max(1,Math.min(18,(inner-2*(series.length-1))/series.length)),all=w*series.length+2*(series.length-1);series.forEach((s,j)=>{if(r[s.key]>0){const yy=y(r[s.key]);svg.append(se('path',{d:barPath(x+(step-all)/2+j*(w+2),yy,w,Math.max(1,y(0)-yy),4),class:s.cls}));}});}
   if(i%every===0)svg.append(se('text',{x:x+step/2,y:H-6,'text-anchor':'middle'},name(r.key)));
   const text=name(r.key,true)+': '+series.map(s=>s.name+' '+format(r[s.key])).join(', ');
   const hit=se('rect',{x,y:T,width:step,height:H-T-B,class:'hit',tabindex:0,'aria-label':text});
   const show=()=>{tip.replaceChildren(h('b',{},name(r.key,true)),...series.map(s=>h('span',{},h('i',{class:s.cls}),s.name+': ',h('b',{},format(r[s.key])))));tip.hidden=false;
    const half=tip.offsetWidth/2;tip.style.left=Math.max(half,Math.min(W-half,x+step/2))+'px';};
   for(const ev of['pointerenter','focus','click'])hit.addEventListener(ev,show);for(const ev of['pointerleave','blur'])hit.addEventListener(ev,()=>tip.hidden=true);
   svg.append(hit);});
  plot.replaceChildren(svg);}
 setTimeout(draw,0);if(window.ResizeObserver)new ResizeObserver(draw).observe(plot);
 return box;}
/** Batang mendatar satu warna dengan nilai tertulis di ujung. */
function barList(items,{format=num,empty='Belum ada data'}){const max=Math.max(0,...items.map(i=>i.value));if(!max)return h('p',{class:'muted'},empty);
 return h('div',{class:'hbars'},items.map(i=>h('div',{class:'hbar',title:i.name+': '+format(i.value)+(i.note?' · '+i.note:'')},h('span',{class:'name'},i.name),h('span',{class:'track'},h('i',{style:'width:'+Math.max(i.value?1:0,i.value/max*100)+'%'})),h('span',{class:'val'},format(i.value),i.note?h('small',{},i.note):null))));}
const numbers=(cols,rows,empty)=>h('details',{class:'noprint'},h('summary',{},'Lihat angka'),table(cols,rows,empty));
function trendCards(r){if(!r.trend)return card(h('p',{class:'muted'},'Grafik tren aktif setelah Code.gs diperbarui.'));
 const scope={day:'14 hari terakhir',week:'per hari dalam minggu ini',month:'per hari dalam bulan ini',year:'per bulan dalam tahun ini'}[r.period],when=['Waktu',x=>bucketName(x.key,true)];
 return[card(h('h2',{},'Nilai order dan pembayaran'),h('p',{class:'small muted'},'Tren '+scope+'.'),columnChart(r.trend,[{key:'value',name:'Nilai order',cls:'c-value'},{key:'paid',name:'Pembayaran diterima',cls:'c-paid'}],{format:money,label:'Grafik nilai order dan pembayaran, '+scope}),numbers([when,['Order',x=>x.orders],['Nilai order',x=>money(x.value)],['Pembayaran',x=>money(x.paid)]],r.trend)),
  card(h('h2',{},'Meter selesai produksi'),h('p',{class:'small muted'},'Tren '+scope+', dalam meter.'),columnChart(r.trend,[{key:'dtf',name:'DTF',cls:'c-dtf'},{key:'sub',name:'Sublim',cls:'c-sub'}],{stacked:true,format:v=>num(v)+' m',label:'Grafik meter selesai DTF dan Sublim, '+scope}),numbers([when,['DTF (m)',x=>num(x.dtf)],['Sublim (m)',x=>num(x.sub)]],r.trend))];}

const FILM_ALL=[['good','Print bagus (good issue)'],['internal','Internal usage (nozzle, QC, film baru, margin)'],['reject','Reject'],['refund','Refund'],['test','Test print'],['waste','Waste'],['other','Habis / selisih opname']];
const filmParts=()=>FILM_ALL.filter(([x])=>x!=='internal'||S?.api>=17);
const share=(v,total)=>total>0?num(Math.round(v/total*1000)/10)+'%':'-';
function filmCards(r){const f=r.current.film,p=r.previous.film;if(!f)return null;
 return[h('h2',{class:'mt'},'Yield PET film DTF'),h('div',{class:'metrics'},metric('Total film terpakai',num(f.total)+' m',delta(f.total,p.total,false)),metric('Print bagus',num(f.good)+' m',delta(f.good,p.good)),metric('Yield',f.yield==null?'Belum ada data':num(f.yield)+'%',delta(f.yield,p.yield),h('span',{class:'small muted'},'print bagus dibagi total terpakai')),metric('Di luar print bagus',num(Math.round((f.total-f.good)*10)/10)+' m',h('span',{class:'small muted'},share(f.total-f.good,f.total)+' dari total'))),
  r.trend?card(h('h2',{},'Head to head per waktu'),columnChart(r.trend,[{key:'filmGood',name:'Print bagus',cls:'c-paid'},{key:'filmLoss',name:'Reject, refund, test, waste, lainnya',cls:'c-value'}],{stacked:true,format:v=>num(v)+' m',label:'Grafik pemakaian PET film: print bagus dibanding lainnya'}),numbers([['Waktu',x=>bucketName(x.key,true)],['Print bagus (m)',x=>num(x.filmGood)],['Lainnya (m)',x=>num(x.filmLoss)]],r.trend)):null,
  card(h('h2',{},'Rekap pemakaian'),barList(filmParts().map(([k,name])=>({name,value:f[k],note:share(f[k],f.total)})),{format:v=>num(v)+' m',empty:'Belum ada pemakaian PET film pada periode ini'}),table([['Kategori',x=>x[1]],['Periode ini',x=>num(f[x[0]])+' m'],['Porsi',x=>share(f[x[0]],f.total)],['Periode lalu',x=>num(p[x[0]])+' m'],['Porsi lalu',x=>share(p[x[0]],p.total)]],filmParts())),
  card(h('h2',{},'Rincian alasan di luar print bagus'),table([['Jenis',x=>x.type],['Keterangan',x=>x.reason],['Meter',x=>num(x.meter)+' m']],f.reasons,'Belum ada catatan.'))];}

/** Baris rekap yang sama dipakai untuk layar dan unduhan Excel. */
function anaSheets(r){const c=r.current,p=r.previous,t=r.targets,u=v=>v??'';
 return[...(r.kpi?[['KPI (skor '+u(r.kpi.score)+')',['KPI','Arah','Bobot (%)','Target','Aktual','Status','Periode lalu','Catatan'],r.kpi.items.map(k=>[k.name,k.dir==='up'?'Naik':'Turun',k.weight,u(k.target),u(k.actual),KPI_STATUS[k.status][0].replace(/^[✓✕] /,''),u(k.previous),k.note?.text||''])]]:[]),['Ringkasan',['Ukuran','Periode ini','Periode lalu'],[['Order',c.summary.orders,p.summary.orders],['Meter',c.summary.meter,p.summary.meter],['Nilai order (Rp)',c.summary.value,p.summary.value],['Pembayaran diterima (Rp)',c.summary.paid,p.summary.paid],['Rata-rata per order (Rp)',c.summary.aov,p.summary.aov]]],
  ['Produksi',['Mesin','Meter','Kapasitas (m)','Utilisasi (%)'],c.machines.map(m=>[MACHINES[m.machine].n,m.meter,u(m.capacity),u(m.util)])],
  ['Mutu dan waktu',['Ukuran','Periode ini','Periode lalu','Target'],[['Order siap',c.ready.count,p.ready.count,''],['Tepat waktu (%)',u(c.ready.pct),u(p.ready.pct),'minimal '+t.ontimeMin],['Lead time lunas ke siap (jam)',u(c.ready.leadHours),u(p.ready.leadHours),''],['Reject (m)',c.quality.rejectM,p.quality.rejectM,''],['Reject (%)',u(c.quality.rejectPct),u(p.quality.rejectPct),'maksimal '+t.rejectMax],['Test print (m)',c.quality.testM,p.quality.testM,''],['Waste (m)',c.quality.wasteM,p.quality.wasteM,''],['Waste (%)',u(c.quality.wastePct),u(p.quality.wastePct),'maksimal '+t.wasteMax]]],
  ...[['Per layanan',c.sales.service],['Per jenis customer',c.sales.type],['Per sumber order',c.sales.source],['10 customer terbesar',c.sales.top]].map(([n,list])=>[n,['Nama','Order','Meter','Nilai (Rp)'],list.map(x=>[SALES_NAME[x.key]||x.key,x.orders,x.meter,x.value])]),
  ['Loss sales',['Alasan','Kejadian','Nilai (Rp)'],c.loss.reasons.map(x=>[x.reason,x.count,x.value])],
  ['Tren',['Waktu','Order','Nilai order (Rp)','Pembayaran (Rp)','DTF (m)','Sublim (m)'],(r.trend||[]).map(x=>[x.key,x.orders,x.value,x.paid,x.dtf,x.sub])],
  ...(c.film?[['Yield PET film',['Kategori','Periode ini (m)','Periode lalu (m)'],[...filmParts().map(([k,n])=>[n,c.film[k],p.film[k]]),['Total terpakai',c.film.total,p.film.total],['Yield (%)',u(c.film.yield),u(p.film.yield)]]],['Alasan pemakaian PET film',['Jenis','Keterangan','Meter'],c.film.reasons.map(x=>[x.type,x.reason,x.meter])]]:[])];}
// CSV dengan pemisah titik koma (pengaturan Excel Indonesia). Teks yang bisa dibaca sebagai rumus diberi apostrof.
function downloadSheets(file,titles,sheets){const cell=v=>{let s=typeof v==='number'?String(v).replace('.',','):String(v??'');if(typeof v!=='number'&&/^[=+\-@\t\r]/.test(s))s="'"+s;return'"'+s.replace(/"/g,'""')+'"';};
 const lines=['sep=;',...titles.map(cell),''];for(const[name,head,rows]of sheets)lines.push(cell(name),head.map(cell).join(';'),...rows.map(x=>x.map(cell).join(';')),'');
 const url=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'})),link=h('a',{href:url,download:file});document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);}
const downloadAnalysis=r=>downloadSheets('Tigalapan-Grafika-analysis-'+r.period+'-'+r.from+'.csv',['Tigalapan Grafika Print Hub - Analysis '+ANA_PERIODS.find(x=>x[0]===r.period)[1],'Periode '+r.from+' s/d '+r.to+'; pembanding '+r.previousFrom+' s/d '+r.previousTo],anaSheets(r));
function anaBody(r){const c=r.current,p=r.previous,t=r.targets,q=c.quality;
 const bars=list=>barList(list.map(x=>({name:SALES_NAME[x.key]||x.key,value:x.value,note:x.orders+' order · '+num(x.meter)+' m'})),{format:money,empty:'Belum ada order pada periode ini'});
 const sales=(title,list)=>card(h('h2',{},title),bars(list),numbers([['Nama',x=>SALES_NAME[x.key]||x.key],['Order',x=>x.orders],['Meter',x=>num(x.meter)],['Nilai order',x=>money(x.value)]],list));
 return[h('p',{},h('b',{},anaRange(r.from,r.to)),h('span',{class:'muted'},' · dibandingkan '+anaRange(r.previousFrom,r.previousTo))),
  kpiSection(r),
  h('h2',{class:'mt'},'Ringkasan'),h('div',{class:'metrics'},metric('Order',c.summary.orders,delta(c.summary.orders,p.summary.orders)),metric('Meter',num(c.summary.meter)+' m',delta(c.summary.meter,p.summary.meter)),metric('Nilai order',money(c.summary.value),delta(c.summary.value,p.summary.value)),metric('Pembayaran diterima',money(c.summary.paid),delta(c.summary.paid,p.summary.paid)),metric('Rata-rata per order',money(c.summary.aov),delta(c.summary.aov,p.summary.aov))),
  compareCards(r),
  h('h2',{class:'mt'},'Produksi dan mutu'),h('div',{class:'metrics'},metric('Tepat waktu',pctText(c.ready.pct),targetTag(c.ready.pct,c.ready.pct>=t.ontimeMin,'target minimal '+t.ontimeMin+'%'),h('span',{class:'small muted'},c.ready.ontime+' dari '+c.ready.count+' order siap')),
   metric('Lead time lunas ke siap',c.ready.leadHours==null?'Belum ada data':num(c.ready.leadHours)+' jam',delta(c.ready.leadHours,p.ready.leadHours,false)),
   metric('Reject',pctText(q.rejectPct),targetTag(q.rejectPct,q.rejectPct<=t.rejectMax,'target maksimal '+t.rejectMax+'%'),h('span',{class:'small muted'},num(q.rejectM)+' m dari '+num(q.produced)+' m')),
   metric('Waste bahan',pctText(q.wastePct),targetTag(q.wastePct,q.wastePct<=t.wasteMax,'target maksimal '+t.wasteMax+'%'),h('span',{class:'small muted'},'waste '+num(q.wasteM)+' m · test print '+num(q.testM)+' m'))),
  card(h('h2',{},'Utilisasi mesin'),table([['Mesin',m=>MACHINES[m.machine].n],['Meter selesai',m=>num(m.meter)],['Kapasitas periode',m=>m.capacity!=null?num(m.capacity)+' m':S.settings[MACHINES[m.machine].norm]?'Belum beroperasi':'Norma belum diatur'],['Utilisasi',m=>m.util==null?'-':h('div',{class:'capcell'},h('span',{},num(m.util)+'%'),h('span',{class:'bar'+(m.util>t.utilMax?' full':m.util<t.utilMin?' high':''),role:'img','aria-label':num(m.util)+'% utilisasi'},h('i',{style:'width:'+Math.min(100,m.util)+'%'})))],['Penilaian',m=>m.util==null?'-':h('span',{class:'tag '+(m.util>t.utilMax?'bad':m.util<t.utilMin?'warn':'ok')},m.util>t.utilMax?'Terlalu padat':m.util<t.utilMin?'Di bawah target':'Sesuai target')]],c.machines),h('p',{class:'small muted'},'Target utilisasi '+t.utilMin+' sampai '+t.utilMax+'%. Kapasitas dihitung dari jam efektif sejak order pertama sampai sekarang. Meter dihitung saat tahap akhir selesai; print sublim mengikuti press.')),
  supportCards(r),
  filmCards(r),
  h('h2',{class:'mt'},'Penjualan'),salesDonuts(c),
  sales('10 customer terbesar',c.sales.top),
  card(h('h2',{},'Loss sales per alasan'),h('div',{class:'row'},h('span',{class:'total'},money(c.loss.value)),h('span',{class:'muted'},c.loss.count+' kejadian'),delta(c.loss.value,p.loss.value,false)),barList(c.loss.reasons.map(x=>({name:x.reason,value:x.value,note:x.count+' kejadian'})),{format:money,empty:'Tidak ada loss sales pada periode ini'}),numbers([['Alasan',x=>x.reason],['Kejadian',x=>x.count],['Nilai',x=>money(x.value)]],c.loss.reasons,'Tidak ada loss sales pada periode ini'))];}
V.analysis=()=>{const head=h('div',{},h('h1',{},'Analysis'),h('p',{class:'muted'},'Tindak lanjut menuju KPI: capaian dibanding target (hijau tercapai, merah belum), dibanding periode lalu, plus catatan penyebab dan tindak lanjut. Weekly = Senin sampai Sabtu.'));
 if(!(S.api>=7))return[head,card(h('p',{},'Analysis aktif setelah Code.gs diperbarui.'))];
 if(!ana.date)ana.date=S.today;
 if(ana.key!==ana.period+ana.date)loadAnalysis();
 const date=h('input',{type:'date',value:ana.date,'aria-label':'Tanggal laporan',style:'width:auto',onchange:e=>{if(e.target.value){ana.date=e.target.value;render();}}});
 return[head,h('div',{class:'row noprint'},h('div',{class:'tabs'},ANA_PERIODS.map(([k,n])=>h('button',{'aria-pressed':String(ana.period===k),onclick:()=>{ana.period=k;render();}},n))),date,
   h('button',{onclick:()=>{ana.key='';render();}},icon('refresh'),'Hitung ulang'),ana.data&&!ana.loading?[h('button',{class:'pri',onclick:()=>downloadAnalysis(ana.data)},'Unduh Excel (CSV)'),h('button',{onclick:()=>print()},'Cetak / PDF')]:null),
  ana.loading?spinner('Menghitung rekap…'):ana.error?card(h('p',{class:'err',role:'alert'},ana.error),h('button',{class:'pri',onclick:()=>{ana.key='';render();}},'Coba Lagi')):ana.data?anaBody(ana.data):null];};

// ---------- Laporan Harian: pengganti laporan di grup WhatsApp ----------
let daily={from:'',to:'',data:null,error:'',loading:false,key:''};const shiftNotes={};
const dailyKey=()=>daily.from+'_'+daily.to;
async function loadDaily(){const key=dailyKey();daily={...daily,loading:true,error:'',key};
 try{const data=await api('POST','/api/daily',S.api>=11?{from:daily.from,to:daily.to}:{date:daily.from});if(daily.key!==key)return;daily={...daily,data,loading:false};}
 catch(e){if(daily.key!==key)return;daily={...daily,data:null,loading:false,error:e.message};}
 if(location.hash==='#laporan')render();}
const clock=t=>new Date(t).toLocaleTimeString('id-ID',{timeZone:'Asia/Makassar',hour:'2-digit',minute:'2-digit'});
const longDate=d=>new Date(d+'T12:00:00+08:00').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
const greet=()=>{const j=Number(new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Makassar'}).slice(0,2));return'Selamat '+(j<11?'pagi':j<15?'siang':j<18?'sore':'malam')+' Pak';};
const unique=list=>[...new Set(list)];
function morningText(r,date){return['QC pagi '+MACHINES[r.machine].n+' · '+longDate(date),'Operator '+r.by+' pukul '+clock(r.at)+' · '+QC_STATE[r.status][0].replace('QC pagi: ',''),r.ng.length?'Tidak sesuai: '+r.ng.join('; ')+'. Tindakan: '+r.action:'Semua butir OK',...r.photos.map(p=>'• '+p.label+': '+(p.drive?driveView(p.drive):'lihat di aplikasi'))].join('\n');}
/** Rekap per customer: jumlah order, nomor order, dan total meter. */
function byCustomer(list){const map=new Map();for(const x of list){const c=map.get(x.customer)||map.set(x.customer,{customer:x.customer,orders:[],meter:0}).get(x.customer);c.orders.push(x.order_no);c.meter=Math.round((c.meter+x.meter)*100)/100;}return[...map.values()].sort((a,b)=>b.meter-a.meter||a.customer.localeCompare(b.customer));}
// Server lama hanya mengirim hasil QC; rekap tetap bisa disusun dari situ.
const recapOf=d=>d.items||[...new Map(d.checks.map(x=>[x.order_no,{...x,finishedAt:null,done:x.at}])).values()];
const RESULT={lolos:['Sesuai','ok'],menunggu:['Menunggu QC','warn'],reject:['Cetak ulang','bad']};
const customerLines=list=>byCustomer(list).map(c=>'• '+c.customer+': '+num(c.meter)+' m ('+c.orders.join(', ')+')');
function shiftText(svc,shift,mine,sent,date){const ok=mine.filter(x=>x.result==='lolos'),wait=mine.filter(x=>x.result==='menunggu'),bad=mine.filter(x=>x.result==='reject'),total=list=>num(list.reduce((a,x)=>a+x.meter,0));
 return[greet(),'Berikut list orderan '+(svc==='dtf'?'DTF':'Sublim')+' shift '+shift+' ('+longDate(date)+') yang telah kami cek dan hasilnya sudah sesuai:',...(ok.length?[...customerLines(ok),'Total: '+ok.length+' order, '+total(ok)+' m']:['(belum ada)']),...(wait.length?['','Selesai cetak, menunggu QC:',...customerLines(wait)]:[]),...(bad.length?['','Dicetak ulang:',...bad.map(x=>'• '+x.customer+' ('+num(x.rejectM||0)+' m)')]:[]),...(sent?.note?['','Catatan: '+sent.note]:[])].join('\n');}
function morningCard(r,date){return card(h('div',{class:'row'},h('h3',{},'QC pagi · '+MACHINES[r.machine].n),h('span',{class:'tag '+QC_STATE[r.status][1]},QC_STATE[r.status][0].replace('QC pagi: ','')),h('button',{class:'noprint',onclick:()=>copy(morningText(r,date),'Laporan QC pagi disalin.')},'Salin untuk WA')),
 h('p',{},'Operator '+r.by+' pukul '+clock(r.at)+(r.approvedBy?' · diputuskan '+r.approvedBy+(r.leaderNote?': '+r.leaderNote:''):'')),r.ng.length?h('p',{},h('span',{class:'tag bad'},r.ng.length+' tidak sesuai'),' '+r.ng.join('; '),h('br'),r.note+'. Tindakan: '+r.action):h('p',{},h('span',{class:'tag ok'},'Semua butir OK')),
 h('div',{class:'thumbs'},r.photos.map(photoView)));}
/** Shift dianggap tutup bila tanggalnya sudah lewat, atau shift 1 sudah melewati jam mulai shift 2, atau hari ini sudah lewat jam produksi. */
function shiftClosed(date,shift,start){if(date!==S.today)return date<S.today;const now=Date.now(),day=Date.parse(date+'T00:00:00+08:00');if(shift===1)return now>=day+(Number(start.slice(0,2))*60+Number(start.slice(3)))*60000;const blocks=blocksOn(Math.floor((day+288e5)/864e5));return blocks.length>0&&now>=day+Math.max(...blocks.map(b=>b[1]))*60000;}
const customerTable=list=>table([['Customer',c=>h('b',{},c.customer)],['Jumlah order',c=>c.orders.length],['No. order',c=>c.orders.join(', ')],['Total meter',c=>h('b',{},num(c.meter)+' m')]],byCustomer(list),'Belum ada order selesai.');
function shiftCard(d,svc,shift){const mine=recapOf(d).filter(x=>x.service===svc&&x.shift===shift),sent=d.submissions.find(x=>x.shift===shift&&x.service===svc),closed=shiftClosed(d.date,shift,d.shift2Start);
 const count=r=>mine.filter(x=>x.result===r).length,meter=num(mine.reduce((a,x)=>a+x.meter,0));
 const when=shift===1?'sampai '+d.shift2Start.replace(':','.'):'mulai '+d.shift2Start.replace(':','.'),id=d.date+svc+shift,note=h('input',{placeholder:'Catatan closing (opsional)','aria-label':'Catatan '+svc+' shift '+shift,value:shiftNotes[id]??sent?.note??'',oninput:e=>shiftNotes[id]=e.target.value,style:'max-width:460px'});
 return card(h('div',{class:'row'},h('h3',{},(svc==='dtf'?'DTF':'Sublim')+' · Shift '+shift),h('span',{class:'tag'},when),h('span',{class:'tag '+(sent||closed?'ok':'warn')},sent?'Dikonfirmasi '+sent.by+' pukul '+clock(sent.at):closed?'Closing: terekap otomatis':'Berjalan, terisi otomatis'),mine.length?h('button',{class:'noprint',onclick:()=>copy(shiftText(svc,shift,mine,sent,d.date),'Laporan shift disalin.')},'Salin untuk WA'):null),
  h('p',{},h('b',{},mine.length+' order selesai · '+meter+' m'),h('span',{class:'muted'},' · '+count('lolos')+' sesuai, '+count('menunggu')+' menunggu QC, '+count('reject')+' cetak ulang')),
  mine.length?[h('h3',{class:'mt'},'Rekap per customer'),customerTable(mine),h('h3',{class:'mt'},'Rincian per order'),table([['No',x=>mine.indexOf(x)+1],['Customer',x=>x.customer],['No. order',x=>x.order_no],['Meter',x=>num(x.meter)+' m'],['Selesai cetak',x=>x.finishedAt?clock(x.finishedAt):'-'],['Hasil QC',x=>{const[t,c]=RESULT[x.result];return h('span',{class:'tag '+c},t+(x.rejectM?' · reject '+num(x.rejectM)+' m':''));}],['Dicek',x=>x.at?clock(x.at)+' · '+(x.by||'-'):'-']],mine)]:h('p',{class:'muted'},'Belum ada order selesai pada shift ini. Daftar terisi sendiri saat operator menekan Selesai curing atau Selesai press.'),
  sent?.note?h('p',{class:'mt'},h('b',{},'Catatan closing: '),sent.note):null,
  is('op','qc','spv')&&d.date<=S.today?h('div',{class:'row mt noprint'},note,h('button',{onclick:ev=>act(ev,async()=>{await api('POST','/api/daily/submit',{date:d.date,shift:String(shift),service:svc,note:note.value||undefined});delete shiftNotes[id];daily.key='';},'Konfirmasi shift '+shift+' tersimpan.')},sent?'Perbarui konfirmasi':'Konfirmasi shift (opsional)')):null);}
function dayTotal(d,title='Total hari ini'){const all=recapOf(d);if(!all.length)return null;const of=s=>all.filter(x=>x.service===s),m=list=>num(list.reduce((a,x)=>a+x.meter,0))+' m';
 return card(h('h2',{},title),h('div',{class:'metrics'},metric('Order selesai',all.length),metric('Total cetak',m(all)),metric('DTF',m(of('dtf')),h('span',{class:'small muted'},of('dtf').length+' order')),metric('Sublim',m(of('sub')),h('span',{class:'small muted'},of('sub').length+' order')),metric('Customer',byCustomer(all).length)));}
const sumM=list=>Math.round(list.reduce((a,x)=>a+x.meter,0)*100)/100;
function rangeView(d){const all=recapOf(d),dates=[...new Set(all.map(x=>x.day))].sort(),of=day=>all.filter(x=>x.day===day);
 return[dayTotal(d,'Total periode')||card(h('p',{class:'muted'},'Belum ada order selesai pada rentang ini.')),
  card(h('h2',{},'Per hari'),table([['Tanggal',x=>h('button',{onclick:()=>{daily.from=daily.to=x;render();}},longDate(x))],['Order',x=>of(x).length],['DTF (m)',x=>num(sumM(of(x).filter(i=>i.service==='dtf')))],['Sublim (m)',x=>num(sumM(of(x).filter(i=>i.service==='sub')))],['Sesuai',x=>of(x).filter(i=>i.result==='lolos').length],['Menunggu QC',x=>of(x).filter(i=>i.result==='menunggu').length],['Cetak ulang',x=>of(x).filter(i=>i.result==='reject').length]],dates,'Belum ada data.')),
  card(h('h2',{},'Rekap per customer'),customerTable(all)),
  card(h('h2',{},'Rincian per order'),table([['Tanggal',x=>x.day],['Shift',x=>x.shift],['Customer',x=>x.customer],['No. order',x=>x.order_no],['Layanan',x=>svcTag(x.service)],['Meter',x=>num(x.meter)+' m'],['Hasil QC',x=>{const[t,c]=RESULT[x.result];return h('span',{class:'tag '+c},t);}]],all,'Belum ada order selesai.')),
  card(h('h2',{},'QC pagi'),table([['Tanggal',r=>r.day],['Mesin',r=>MACHINES[r.machine].n],['Operator',r=>r.by],['Status',r=>h('span',{class:'tag '+QC_STATE[r.status][1]},QC_STATE[r.status][0].replace('QC pagi: ',''))],['Foto',r=>h('div',{class:'thumbs'},r.photos.map(photoView))]],d.morning,'Belum ada laporan QC pagi.'))];}
function downloadDaily(d){const all=recapOf(d);downloadSheets('Tigalapan-Grafika-laporan-harian-'+daily.from+'_'+daily.to+'.csv',['Tigalapan Grafika Print Hub - Laporan Harian','Periode '+daily.from+' s/d '+daily.to],[
 ['Rekap per customer',['Customer','Jumlah order','Total meter','No. order'],byCustomer(all).map(c=>[c.customer,c.orders.length,c.meter,c.orders.join(', ')])],
 ['Rincian per order',['Tanggal','Shift','Layanan','No. order','Customer','Meter','Hasil QC','Reject (m)'],all.map(x=>[x.day||daily.from,x.shift,x.service==='dtf'?'DTF':'Sublim',x.order_no,x.customer,x.meter,RESULT[x.result][0],x.rejectM||0])]]);}

// Order yang dibuat otomatis dari nota Moka dan belum punya file desain.
// Sejak api 26 order Moka yang lunas langsung masuk antrian; file desain tetap bisa dilengkapi CS sebelum cetak.
const needsFile=o=>o.source==='Moka'&&!o.file&&!o.fileKey&&(o.status==='bayar'||(S.api>=26&&o.status==='antrian'));
// Sejak api 29: order Moka retail yang ukurannya tidak dikenal (DTF HURUF, DTF CUSTOM) punya area 0 dan harus diisi CS sebelum dicetak.
const needsArea=o=>S.api>=29&&o.source==='Moka'&&['bayar','antrian'].includes(o.status)&&!o.started&&!o.reworkM&&(!(Number(o.filmM)>0)||/Ukuran item belum dikenal/.test(o.note||''));
const needsFix=o=>needsFile(o)||needsArea(o);
function completeForm(o){const ref=h('input',{placeholder:'Nama file / tautan Drive','aria-label':'File desain order '+o.id,style:'width:220px',value:o.file||o.customer||''}),
  design=h('input',{type:'number',min:1,step:1,placeholder:'Area desain total (cm)','aria-label':'Area desain total (cm)',style:'width:170px'}),
  files=h('input',{type:'number',min:1,step:1,placeholder:'Jumlah file','aria-label':'Jumlah file desain',style:'width:110px'}),print=h('input',{type:'number',min:1,step:1,placeholder:'Area print (cm)','aria-label':'Area print aktual (cm)',style:'width:140px'}),
  dl=h('input',{type:'date','aria-label':'Deadline'}),cust=o.custCode?null:h('input',{placeholder:'Kode customer (opsional)','aria-label':'Kode customer',style:'width:170px'});
 const area=needsArea(o);
 return[o.custCode?null:h('span',{class:'tag warn'},'Customer belum cocok di database'),area?h('span',{class:'tag bad'},'Ukuran item belum dikenal: isi area desain total'):null,ref,files,o.type==='maklon'?print:area?design:null,dl,cust,h('button',{class:'pri',onclick:ev=>act(ev,async()=>{if(!ref.value.trim())throw new Error('Isi nama file.');if(area&&!(Number(design.value)>0))throw new Error('Isi area desain dalam cm (panjang film yang dipakai).');
  return api('POST',`/api/orders/${o.dbId}/complete`,{file_ref:ref.value.trim(),files:files.value?Number(files.value):undefined,design_m:area?Number(design.value)/100:undefined,print_m:print.value?Number(print.value)/100:undefined,deadline:dl.value||undefined,customer_code:cust&&cust.value.trim()?cust.value.trim().toUpperCase():undefined});},
  r=>o.status==='antrian'?'Order tersimpan. Operator bisa mulai cetak.':r.released?'Order lengkap dan sudah lunas: masuk antrian cetak.':'Order lengkap. Masuk antrian setelah lunas.')},needsFile(o)?'Lengkapi order':'Simpan order')];}
V.cs=()=>{const list=S.orders.filter(o=>['cek','revisi','bayar'].includes(o.status)||needsFix(o)).sort((a,b)=>needsFix(b)-needsFix(a)),acting=is('cs','spv');
 return[h('h1',{},'Customer Service Desk'),h('p',{class:'muted'},'Satu CS menangani DTF dan Sublim: terima file, teruskan permintaan revisi dari Operator, dan pastikan order lunas sebelum antrian.'),list.length?list.map(o=>{
 const why=sel('Alasan tolak',['Harga tidak cocok','Customer batal','Deadline tidak terkejar','Bahan habis','Double input'].map(x=>[x,x]));
 const reject=h('button',{class:'d',onclick:ev=>act(ev,()=>api('POST',`/api/orders/${o.dbId}/reject`,{reason:why.value}),r=>r.paid>0?'Order ditolak. Sudah ada pembayaran '+money(r.paid)+', selesaikan pengembalian secara manual.':'Order ditolak.')},'Tolak');
 const next=h('input',{placeholder:'Nama file / tautan revisi','aria-label':'File revisi',style:'width:220px'}),nextUp=h('input',{type:'file','aria-label':'Unggah revisi'});
 let body;
 if(o.status==='cek')body=h('span',{class:'tag warn'},'Menunggu Operator memeriksa file');
 else if(o.status==='revisi')body=[h('button',{onclick:()=>copy('Halo '+o.customer+', file order '+o.id+' belum layak cetak: '+o.issue+'. Mohon kirim file revisi.','Pesan revisi disalin.')},'Salin permintaan revisi'),next,nextUp,h('button',{class:'pri',onclick:ev=>act(ev,async()=>{if(!next.value.trim()&&!nextUp.files.length)throw new Error('Isi atau unggah file revisi dari customer.');const key=nextUp.files.length?await upload('artwork',nextUp.files[0]):undefined;return api('POST',`/api/orders/${o.dbId}/revise`,{file_ref:next.value.trim()||nextUp.files[0].name,file_key:key});},'File revisi dikirim ke Operator.')},'Kirim ulang ke Operator')];
 else if(needsFix(o))body=completeForm(o);
 else body=[h('button',{onclick:()=>copy(billText(o),'Pesan tagihan disalin.')},'Salin pesan tagihan'),h('span',{class:'tag warn'},'Menunggu konfirmasi lunas')];
 return card(h('div',{class:'row'},h('h3',{},o.id+' · '+o.customer),svcTag(o.service),typeTag(o.type),stTag(o),payTag(o)),h('p',{},itemsText(o),h('br'),'Sumber '+o.source+' · '+(o.wa||'-')+' · File: ',fileView(o),h('br'),num(meterOf(o))+' m · Total '+money(o.total)+(o.deadline?' · Deadline '+dlText(o.deadline):'')+(o.note?' · '+o.note:''),' ',lateTag(o),' ',holdTag(o)),resiBox(o),o.status==='revisi'?h('p',{class:'small',style:'color:var(--bad)'},'Catatan Operator: '+o.issue):null,acting?h('div',{class:'row'},body,o.status==='antrian'?null:[why,reject]):null);}):card(h('p',{},'Tidak ada order yang menunggu CS.'))];};

V.cekfile=()=>{const list=S.orders.filter(o=>o.status==='cek'),acting=is('op','spv');
 return[h('h1',{},'Cek file'),h('p',{class:'muted'},'Pemeriksaan pre-press oleh Operator. File layak diteruskan ke antrian setelah lunas; file bermasalah dikembalikan ke CS.'),list.length?list.map(o=>{const c=checklist(FILE_CHECKS),why=h('input',{placeholder:'Kendala file (wajib bila tidak layak)','aria-label':'Kendala file',style:'width:260px'});
 return card(h('div',{class:'row'},h('h3',{},o.id+' · '+o.customer),svcTag(o.service),payTag(o)),h('p',{},itemsText(o),h('br'),'File: ',fileView(o),o.deadline?h('span',{},h('br'),'Deadline: '+dlText(o.deadline)+' ',lateTag(o)):null,o.note?h('span',{},h('br'),'Catatan: '+o.note):null),acting?[c.view,h('div',{class:'row mt'},h('button',{class:'pri',onclick:ev=>{if(!c.all())return toast('Centang semua butir, atau tandai tidak layak.');act(ev,()=>api('POST',`/api/orders/${o.dbId}/file-check`,{ok:true,checks:c.values()}),r=>r.released?'File layak. Order lunas dan masuk antrian cetak.':'File layak. CS diminta menagih pelunasan.');}},'File layak'),why,h('button',{class:'d',onclick:ev=>{if(!why.value.trim())return toast('Tulis kendala file.');act(ev,()=>api('POST',`/api/orders/${o.dbId}/file-check`,{ok:false,issue:why.value}),'Dikembalikan ke CS untuk revisi customer.');}},'Tidak layak'))]:null);}):card(h('p',{},'Tidak ada file yang menunggu diperiksa.'))];};

const QC_STATE={menunggu:['QC pagi: menunggu persetujuan','warn'],siap:['QC pagi: siap produksi','ok'],tahan:['QC pagi: tahan produksi','bad']};
const qcToday=m=>S.qcReports.filter(r=>r.machine===m&&r.day===S.today).pop();
const qcTag=m=>{const[t,c]=QC_STATE[qcToday(m)?.status]||['QC pagi belum diisi','warn'];return h('span',{class:'tag '+c},t);};

// Order yang sudah selesai cetak dan sedang curing. Mesin sudah bebas; Selesai curing memindahkan order ke QC.
function curingList(m,run,post){const list=S.orders.filter(o=>o.stage===m&&curing(o)).sort((a,b)=>a.finished-b.finished);if(!list.length)return null;
 return[h('h3',{class:'mt'},'Sedang curing ('+list.length+')'),h('p',{class:'small muted'},'Mesin sudah bebas untuk order berikutnya. Tekan Selesai curing setelah curing rampung, order lalu masuk QC.'),
  table([['Order',o=>h('span',{},o.id,h('br'),h('span',{class:'small muted'},o.customer))],['Meter',o=>num(meterOf(o))],['Selesai cetak',o=>dt(o.finished)],['Perkiraan curing selesai',o=>dt(addWork(o.finished,cureSec(o)))],['Deadline',o=>o.deadline?dlText(o.deadline):'-'],['Aksi',o=>run?h('button',{class:'pri',onclick:post(o,'cure',null,'Curing selesai. Order menunggu QC.')},'Selesai curing'):null]],list,'')];}
let prodSvc='all';
V.produksi=()=>{const est=estimates(),run=is('op','spv'),lead=is('spv');return[h('h1',{},'Production Board'),h('p',{class:'muted'},'Estimasi mengikuti jam efektif dan hari libur di server. Satu mesin satu pekerjaan. Hanya order yang sudah lunas (dikonfirmasi CS) yang masuk antrian.'),svcTabs(prodSvc,k=>prodSvc=k),h('div',{id:'live'},liveParts(prodSvc)),prodSvc!=='sub'?dtfMaterials():null,prodSvc!=='dtf'?subMaterials():null,h('h2',{class:'mt'},'Tindakan per mesin'),Object.entries(MACHINES).filter(([,d])=>prodSvc==='all'||d.svc===prodSvc).map(([m,d])=>{const q=queueOf(m),n=S.settings[d.norm];
 const post=(o,path,body,msg)=>ev=>act(ev,()=>api('POST',`/api/orders/${o.dbId}/${path}`,body?body():{}),msg);
 const startMsg=r=>(m==='cal'?'Press dimulai.':'Cetak dimulai. Pastikan setting RIP: mirror'+(m==='dtf'?' dan white underbase.':'.'))+(r&&r.warn&&r.warn.length?' PERHATIAN: '+r.warn.join('; ')+'.':'');
 const action=o=>{if(o.source==='DTF Pro')return h('span',{class:'tag'},'Dikerjakan di DTF Pro');if(o.status==='antrian')return[run?(maintOf(m)?h('span',{class:'tag bad'},'Mesin maintenance'):qcHeld(m)?h('span',{class:'tag bad'},'Ditahan QC pagi'):h('button',{class:'pri',onclick:post(o,'start',null,startMsg)},m==='cal'?'Mulai press':'Mulai cetak')):null,lead?h('button',{onclick:post(o,'priority',()=>({on:!o.priority}),o.priority?'Prioritas dilepas.':'Order diprioritaskan.')},o.priority?'Lepas prioritas':'Prioritaskan'):null];
  if(!run)return null;
  if(curing(o))return h('button',{class:'pri',onclick:post(o,'cure',null,'Curing selesai. Order menunggu QC.')},'Selesai curing');
  const text=m==='cal'?'Selesai press':'Selesai cetak';
  if(S.api>=6)return h('button',{class:'pri',onclick:()=>openFinish(o)},text);
  if(m==='subp')return h('button',{class:'pri',onclick:post(o,'finish',null,'Print selesai. Order lanjut ke antrian press.')},text);
  const t=h('input',{type:'number',placeholder:'Suhu °C','aria-label':'Suhu',style:'width:95px'}),s=h('input',{type:'number',placeholder:'Detik','aria-label':'Lama detik',style:'width:85px'});
  return[t,s,h('button',{class:'pri',onclick:ev=>{if(!(Number(t.value)>0&&Number(s.value)>0))return toast('Isi suhu dan lama proses.');post(o,'finish',()=>({temp:Number(t.value),seconds:Number(s.value)}),'Selesai. Order menunggu QC.')(ev);}},text)];};
 return card(h('div',{class:'row',id:'mesin-'+m},h('h2',{},d.n),svcTag(d.svc),qcTag(m),h('span',{class:'tag'},n?num(n/60)+' menit per meter':'Norma belum diatur')),m==='dtf'?h('p',{class:'small muted'},'Curing standar: 130 sampai 150 °C, 60 sampai 90 detik, tekstur kulit jeruk merata.'):null,heldBox(m),maintBox(m,run),table([['Order',o=>h('span',{},o.id,o.priority?h('span',{class:'tag warn'},'Prioritas'):null,h('br'),h('span',{class:'small muted'},o.customer))],['Meter',o=>num(meterOf(o))],['File',fileView],['Bahan',o=>matView(o,m)],['Status',stTag],['Estimasi selesai',o=>dt(est[o.id])],['Deadline',o=>o.deadline?h('span',{},dlText(o.deadline),' ',lateTag(o,est[o.id])):'-'],['Aksi',o=>h('div',{class:'row'},action(o))]],q,'Antrian kosong'),curingList(m,run,post));}),(()=>{const o=finishForm&&S.orders.find(x=>x.dbId===finishForm.id&&busy(x)&&!curing(x));return o&&run?finishCard(o):null;})(),hasCap()?[card(h('h2',{},'Kapasitas 7 hari kerja'),capTable(prodSvc)),bookingCard(prodSvc),overtimeCard()]:null];};

// Panel maintenance per mesin: tandai mesin berhenti (penyebab, perkiraan menit), lalu Selesai dengan tindakan, PET film cek/test print, dan cetakan gagal.
const MT_CAUSES=['Nozzle tersumbat / cek nozzle','Hasil print bergaris','Ganti / isi tinta','Head cleaning','Film / kertas macet','Heater / curing bermasalah','Kalibrasi / setting mesin','Listrik / komputer / RIP','Servis rutin','Lainnya'];
const mtDur=min=>{min=Math.max(0,Math.round(min));return min<60?min+' menit':Math.floor(min/60)+' jam'+(min%60?' '+(min%60)+' menit':'');};
let mtOpen='';
function maintBox(m,run){if(!(S.api>=32))return null;const mt=maintOf(m),hist=(S.maintenance||[]).filter(x=>x.machine===m&&x.end!=null).slice(-5).reverse();
 const histView=hist.length?h('details',{class:'mt'},h('summary',{class:'small'},'Riwayat maintenance mesin ini ('+hist.length+' terakhir)'),table([['No',x=>x.no],['Mulai',x=>dt(x.start)],['Lama',x=>mtDur((x.end-x.start)/60000)],['Penyebab',x=>x.cause+(x.note?' · '+x.note:'')],['Tindakan',x=>x.action||'-'],['PET film',x=>x.filmCm||x.rejectCm?[x.filmCm?num(x.filmCm)+' cm test':'',x.rejectCm?num(x.rejectCm)+' cm reject':''].filter(Boolean).join(', '):'-'],['Oleh',x=>x.by+(x.endBy&&x.endBy!==x.by?' / '+x.endBy:'')]],hist)):null;
 if(!mt){if(!run)return histView;
  if(mtOpen!==m)return h('div',{class:'row mt'},h('button',{onclick:()=>{mtOpen=m;render();}},'Mulai maintenance'),h('span',{class:'small muted'},'Pakai bila mesin berhenti di tengah produksi (nozzle, print bergaris, ganti tinta). Jadwal antrian ikut bergeser.'),histView);
  const cause=sel('Penyebab',[['','Pilih penyebab'],...MT_CAUSES.map(x=>[x,x])],{style:'width:auto'}),est=h('input',{type:'number',min:5,step:5,value:30,inputmode:'numeric','aria-label':'Perkiraan lama perbaikan (menit)',style:'width:110px'}),note=h('input',{placeholder:'Keterangan (wajib untuk Lainnya)','aria-label':'Keterangan maintenance',maxlength:300});
  return h('div',{class:'card notice mt'},h('h3',{},'Mulai maintenance · '+MACHINES[m].n),h('div',{class:'f'},lab('Penyebab',cause),lab('Perkiraan lama (menit)',est),lab('Keterangan',note)),
   h('p',{class:'small muted'},'Selama maintenance mesin dianggap tidak mencetak: tombol Mulai cetak dikunci dan estimasi antrian bergeser sampai perkiraan selesai.'),
   h('div',{class:'row'},h('button',{class:'d',onclick:ev=>{if(!cause.value)return toast('Pilih penyebab.');if(cause.value==='Lainnya'&&!note.value.trim())return toast('Isi keterangan untuk penyebab Lainnya.');const e=Math.round(Number(est.value));if(!(e>=5&&e<=4320))return toast('Perkiraan lama 5 sampai 4320 menit.');
    act(ev,async()=>{const r=await api('POST','/api/maintenance/start',{machine:m,cause:cause.value,est_min:e,note:note.value.trim()||undefined});mtOpen='';return r;},r=>'Maintenance '+r.no+' dimulai. Perkiraan selesai '+dt(r.expect)+'.');}},'Mesin berhenti, mulai maintenance'),h('button',{onclick:()=>{mtOpen='';render();}},'Batal')),histView);}
 const late=Date.now()>addWork(mt.start,mt.estMin*60);
 const head=h('div',{class:'row'},h('span',{class:'tag bad'},'Maintenance '+mt.no),h('b',{},mt.cause),mt.note?h('span',{class:'small'},mt.note):null);
 const info=h('p',{class:'small'},'Mulai '+dt(mt.start)+' oleh '+mt.by+' · sudah '+mtDur((Date.now()-mt.start)/60000)+' · perkiraan '+mtDur(mt.estMin)+(late?' (sudah lewat, jadwal dianggap selesai paling cepat 15 menit lagi)':', selesai ±'+dt(mt.expect)));
 if(!run)return h('div',{class:'card notice mt'},head,info,histView);
 const ext=h('input',{type:'number',min:5,step:5,value:mt.estMin,inputmode:'numeric','aria-label':'Perkiraan lama baru (menit, dihitung dari mulai)',style:'width:110px'});
 const action=h('input',{placeholder:'Tindakan perbaikan (wajib), mis. head cleaning 2x, nozzle OK','aria-label':'Tindakan perbaikan',maxlength:300});
 const cm=aria=>h('input',{type:'number',min:0,step:0.1,inputmode:'decimal','aria-label':aria,placeholder:'0',style:'width:110px'});
 const film=cm('PET film untuk cek nozzle / test print (cm)'),rej=cm('Cetakan gagal / reject (cm)');
 const dtfOrders=(S.orders||[]).filter(o=>o.service==='dtf'&&['antrian','produksi','curing','qc'].includes(o.status)),order=sel('Order yang terkena',[['','Tanpa order (Internal)'],...dtfOrders.map(o=>[o.id,o.id+' · '+o.customer])],{style:'width:auto'});
 const roll=S.film?.loaded;
 return h('div',{class:'card notice mt'},head,info,
  h('div',{class:'row'},h('span',{class:'small'},'Perlu lebih lama? Perkiraan total'),ext,h('span',{class:'small'},'menit'),h('button',{onclick:ev=>{const e=Math.round(Number(ext.value));if(!(e>=5&&e<=4320))return toast('Perkiraan lama 5 sampai 4320 menit.');act(ev,()=>api('POST','/api/maintenance/extend',{id:mt.id,est_min:e}),r=>'Perkiraan selesai '+r.no+' menjadi '+dt(r.expect)+'.');}},'Ubah perkiraan')),
  h('h3',{class:'mt'},'Selesai maintenance'),h('div',{class:'f'},lab('Tindakan perbaikan',action),
   m==='dtf'?[lab('PET film cek / test print (cm)',film),lab('Cetakan gagal / reject (cm)',rej),lab('Order yang terkena reject',order)]:null),
  m==='dtf'?h('p',{class:'small muted'},roll?'Dipotong dari roll terpasang '+roll.lot+' (sisa '+num3(roll.left)+' m): cek/test print masuk internal usage ("Test maintenance"), cetakan gagal masuk Reject dengan penyebab '+mt.cause+'. Kosongkan bila tidak ada.':'Belum ada roll PET film terpasang, kolom cm dikosongkan saja.'):null,
  h('button',{class:'pri',onclick:ev=>{if(!action.value.trim())return toast('Isi tindakan perbaikan.');const f=m==='dtf'?Number(film.value)||0:0,r=m==='dtf'?Number(rej.value)||0:0;if(f<0||r<0)return toast('cm tidak boleh negatif.');
   act(ev,()=>api('POST','/api/maintenance/end',{id:mt.id,action:action.value.trim(),...(f?{film_cm:Math.round(f*10)/10}:{}),...(r?{reject_cm:Math.round(r*10)/10}:{}),...(r&&order.value?{order_no:order.value}:{})}),x=>'Maintenance '+x.no+' selesai ('+mtDur(x.minutes)+'). Mesin siap mencetak lagi.'+(x.lot?' PET film dipotong dari '+x.lot+'.':''));}},'Selesai maintenance, mesin siap'),histView);}

let qcMachine='dtf';
// Isian QC pagi disimpan sementara per mesin dan hari, agar tidak hilang bila HP memuat ulang halaman setelah membuka kamera.
const drafts={},painters={};
const draftKey=m=>'sdp-qc-'+me.code+'-'+m+'-'+S.today;
const EXTRA_PHOTOS=['Bukti tambahan 1','Bukti tambahan 2','Bukti tambahan 3'];
function draftOf(m){const k=draftKey(m);if(!drafts[k]){try{drafts[k]=JSON.parse(sessionStorage.getItem(k));}catch(e){}drafts[k]=drafts[k]||{answers:[],note:'',action:'',photos:{}};}return drafts[k];}
function saveDraft(m){const k=draftKey(m),d=drafts[k];if(!d)return;const photos=Object.fromEntries(Object.entries(d.photos).filter(([,p])=>p.key).map(([l,p])=>[l,{key:p.key,drive:p.drive,size:p.size,status:'ok'}]));try{sessionStorage.setItem(k,JSON.stringify({...d,photos}));}catch(e){}}
function dropDraft(m){const k=draftKey(m);delete drafts[k];try{sessionStorage.removeItem(k);}catch(e){}}
const driveThumb=(id,w)=>'https://drive.google.com/thumbnail?id='+encodeURIComponent(id)+'&sz=w'+w;
const driveView=id=>'https://drive.google.com/file/d/'+encodeURIComponent(id)+'/view';
const driveLink=(id,text)=>h('a',{href:driveView(id),target:'_blank',rel:'noopener noreferrer'},text);
const photoView=p=>p.drive?h('a',{class:'thumb',href:driveView(p.drive),target:'_blank',rel:'noopener noreferrer'},h('img',{src:driveThumb(p.drive,200),alt:'',loading:'lazy',onerror:e=>e.target.remove()}),h('span',{},p.label)):h('div',{},h('a',{href:'/api/files/'+p.key},p.label));
function photoBox(m,label){const d=draftOf(m),id=draftKey(m)+label,box=h('div',{class:'photo'});
 async function start(file){const p={file,preview:URL.createObjectURL(file),size:file.size,status:'upload'};d.photos[label]=p;painters[id]();
  try{const r=await uploadFile('qc_photo',file,MACHINES[m].n+' '+label);Object.assign(p,{key:r.key,drive:r.drive_id,status:'ok'});}catch(e){Object.assign(p,{status:'fail',error:e.message});}
  if(d.photos[label]===p){saveDraft(m);painters[id]();}}
 const pick=(text,ic,camera,main)=>{const input=h('input',{type:'file',accept:'image/*',capture:camera?'environment':null,hidden:true,'aria-label':text+' '+label,onchange:e=>{const f=e.target.files[0];e.target.value='';if(f)start(f);}});
  return h('span',{},h('button',{type:'button',class:main?'pri':'',onclick:()=>input.click()},icon(ic),text),input);};
 painters[id]=()=>{const p=d.photos[label],src=p&&(p.preview||(p.drive&&driveThumb(p.drive,600))),size=p?.size?' · '+num(p.size/1048576)+' MB':'';
  box.replaceChildren(h('b',{},EXTRA_PHOTOS.includes(label)?label+' (opsional)':'Foto wajib: '+label),...[src?h('img',{src,alt:'Pratinjau '+label,onerror:e=>e.target.remove()}):null,
   !p?null:p.status==='upload'?h('div',{class:'row',role:'status'},h('span',{class:'spin'}),'Mengunggah kualitas asli'+size+'…')
    :p.status==='fail'?h('div',{class:'err',role:'alert'},'Gagal diunggah: '+p.error+' ',h('button',{type:'button',onclick:()=>start(p.file)},'Coba Lagi'))
    :h('div',{class:'row'},h('span',{class:'tag ok'},(p.drive?'Tersimpan di Drive':'Terunggah')+size),p.drive?driveLink(p.drive,'Buka di Drive'):null),
   h('div',{class:'row'},pick(p?'Foto ulang':'Ambil foto','camera',true,!p),pick('Pilih dari galeri','image',false,false))].filter(Boolean));};
 painters[id]();return box;}
function morningForm(m){const d=draftOf(m),rows=[],labels=[];
 const groups=MORNING[m].map(g=>h('div',{class:'mt'},h('h3',{},g.time+' · '+g.title),g.checks.map(t=>{const i=rows.length,s=sel(t,[['','Pilih'],['OK','OK'],['NG','Tidak sesuai']],{style:'width:150px',value:d.answers[i]||'',onchange:e=>{d.answers[i]=e.target.value;saveDraft(m);}});rows.push(s);return h('div',{class:'row',style:'justify-content:space-between;margin-bottom:6px'},h('span',{style:'flex:1;min-width:200px'},t),s);}),
  g.photo?(labels.push(g.photo),photoBox(m,g.photo)):null));
 // Bukti tambahan (opsional), maksimal tiga foto.
 const extras=EXTRA_PHOTOS.filter((l,i)=>d.photos[l]||i<(d.extra||0));
 groups.push(h('div',{class:'mt'},S.api>=9?[extras.map(l=>photoBox(m,l)),extras.length<EXTRA_PHOTOS.length?h('button',{type:'button',onclick:()=>{d.extra=extras.length+1;saveDraft(m);render();}},icon('plus'),'Tambah bukti foto'):null]:null));
 const field=(k,ph,aria)=>h('input',{placeholder:ph,'aria-label':aria,value:d[k],oninput:e=>{d[k]=e.target.value;saveDraft(m);}});
 const note=field('note','Temuan (wajib bila ada yang tidak sesuai)','Temuan'),action=field('action','Tindakan awal (wajib bila ada yang tidak sesuai)','Tindakan awal');
 const send=ev=>{if(rows.some(r=>!r.value))return toast('Setiap butir wajib dipilih OK atau Tidak sesuai.');
  const miss=labels.find(l=>d.photos[l]?.status!=='ok');if(miss)return toast(d.photos[miss]?.status==='upload'?'Tunggu foto '+miss+' selesai diunggah.':'Lampirkan foto '+miss+'.');
  if(rows.some(r=>r.value==='NG')&&(!note.value.trim()||!action.value.trim()))return toast('Temuan dan tindakan awal wajib diisi.');
  const added=EXTRA_PHOTOS.filter(l=>d.photos[l]),unready=added.find(l=>d.photos[l].status!=='ok');if(unready)return toast('Tunggu '+unready+' selesai diunggah, atau ganti fotonya.');
  act(ev,async()=>{await api('POST','/api/qc/morning',{machine:m,answers:rows.map(r=>r.value),photos:[...labels,...added].map(l=>({label:l,key:d.photos[l].key})),note:note.value,action:action.value});dropDraft(m);},'Laporan QC pagi terkirim, menunggu persetujuan leader.');};
 return[groups,h('div',{class:'f mt'},note,action),h('div',{class:'mt'},h('button',{class:'pri big',onclick:send},'Kirim laporan QC pagi'))];}
function qcApproval(r){
 if(!(is('spv')&&r.status==='menunggu'))return h('span',{class:'small muted'},r.approvedBy?'Oleh '+r.approvedBy+(r.leaderNote?': '+r.leaderNote:''):'Menunggu SPV');
 // Laporan dengan butir tidak sesuai hanya bisa ditahan (aturan server); alasannya diisi awal dari temuan operator dan boleh diubah.
 const bad=r.ng.length>0,err=h('div',{class:'err small',role:'alert',hidden:true},'Isi alasan dulu, lalu klik Tahan produksi lagi.');
 const ln=h('input',{placeholder:'Catatan leader (wajib bila ditahan)','aria-label':'Catatan leader',maxlength:1500,style:'width:260px;max-width:100%',value:bad?r.note:'',oninput:()=>err.hidden=true});
 const decide=(st,msg)=>ev=>act(ev,()=>api('POST',`/api/qc/morning/${r.id}/decide`,{decision:st,note:ln.value.trim()}),msg);
 const hold=ev=>{if(!ln.value.trim()){err.hidden=false;ln.focus();return;}decide('tahan',r.day===S.today?'Produksi '+MACHINES[r.machine].n+' ditahan. Operator perbaiki, lalu kirim QC ulang.':'Laporan ditandai tahan.')(ev);};
 return h('div',{},h('div',{class:'row'},ln,bad?null:h('button',{class:'pri',onclick:decide('siap','Disetujui. Mesin siap produksi.')},'Setujui'),h('button',{class:'d',onclick:hold},'Tahan produksi')),err,
  bad?h('p',{class:'small muted'},'Ada butir tidak sesuai, jadi tidak bisa disetujui. Tahan produksi, lalu operator perbaiki dan kirim QC ulang.'):null);}
const qcHeld=m=>{const r=qcToday(m);return r?.status==='tahan'?r:null;};
/** Tindak lanjut mesin yang ditahan leader hari ini: alasan, lalu perbaikan (maintenance) dan QC ulang. */
function heldBox(m){const r=qcHeld(m);if(!r)return null;const pages=allowed();
 const redo=()=>{qcMachine=m;goto('qc');setTimeout(()=>document.getElementById('qc-form')?.scrollIntoView({behavior:'smooth',block:'start'}),100);};
 return h('div',{class:'card notice bad mt'},h('h3',{},'Produksi ditahan · '+MACHINES[m].n),h('p',{},'Alasan: '+(r.leaderNote||'-')+' (oleh '+r.approvedBy+')'),
  h('p',{class:'small'},'Order baru di mesin ini tidak bisa dimulai. Perbaiki mesin, kirim QC ulang, lalu leader menyetujui laporan yang baru.'),
  h('div',{class:'row'},is('op','qc','spv')&&pages.includes('qc')?h('button',{class:'pri',onclick:redo},'Kirim QC ulang'):null,
   maintOf(m)?h('span',{class:'tag bad'},'Sedang maintenance'):S.api>=32&&is('op','spv')&&pages.includes('produksi')?h('button',{onclick:()=>{mtOpen=m;prodSvc='all';goto('produksi');setTimeout(()=>document.getElementById('mesin-'+m)?.scrollIntoView({behavior:'smooth',block:'start'}),100);}},'Mulai maintenance'):null));}
// Setting kecepatan DTF: dipilih tiap hari, kapasitas dan jadwal mengikuti. Belum dipilih = pilihan terakhir tetap dipakai.
const hasDtfMode=()=>!!S.features?.includes('dtfMode')&&!!S.dtfMode;
const speedText=s=>num(s/60)+' menit per meter';
const dtfModeText=()=>(S.dtfMode.preset?'Setting '+S.dtfMode.preset+' · ':'')+speedText(S.settings.normDtf);
function dtfModeCard(){if(!hasDtfMode())return null;const m=S.dtfMode,can=is('op','qc','spv'),sec=blocksOfSettings().reduce((a,b)=>a+b[1]-b[0],0)*60;
 return card(h('h2',{},'Setting produksi DTF hari ini'),h('div',{class:'row'},[1,2].map(p=>{const s=S.settings['normDtf'+p],on=m.chosen&&m.preset===p;
   return h('button',{class:on?'pri':'','aria-pressed':on?'true':'false',disabled:!can||on,onclick:ev=>act(ev,()=>api('POST','/api/qc/dtf-mode',{preset:p}),'Setting '+p+' dipakai hari ini. Kapasitas mengikuti '+speedText(s)+'.')},(on?'✓ ':'')+'Setting '+p+' · '+speedText(s)+' · '+num(Math.round(sec*S.settings.capPct/100/s))+' m per hari');})),
  m.chosen?h('p',{class:'small muted mt'},'Dipilih oleh '+m.by+', '+dt(m.at)+'. Bisa diganti kapan saja; Capacity Board dan estimasi langsung mengikuti.'):h('p',{class:'mt'},h('span',{class:'tag warn'},'Belum dipilih hari ini'),' Sementara memakai '+dtfModeText()+'.'));}
V.qc=()=>{const wait=S.orders.filter(o=>o.status==='qc'),pack=S.orders.filter(o=>o.status==='packing'),acting=is('op','qc','spv'),cur=qcToday(qcMachine),reports=S.qcReports.slice().reverse();
 return[h('h1',{},'QC'),h('p',{class:'muted'},'Dikerjakan petugas QC atau Operator. QC pagi tetap diisi dan diperiksa leader, tetapi tidak menentukan mulai produksi: mesin terbaca bekerja saat order dicetak.'),Object.keys(MACHINES).map(heldBox),dtfModeCard(),
 card(h('h2',{},'QC pagi mesin (STD-OPR-006, 08.30 sampai 09.00)'),h('div',{class:'row'},Object.entries(MACHINES).map(([m,d])=>h('button',{class:qcMachine===m?'pri':'',onclick:()=>{qcMachine=m;render();}},d.n))),h('div',{class:'mt'},qcTag(qcMachine)),
  qcMachine!=='dtf'?h('p',{class:'small muted'},'Checklist mesin sublim masih usulan, menunggu SOP final.'):null,
  !acting?null:cur&&cur.status!=='tahan'?h('p',{class:'small muted mt'},'Laporan hari ini sudah dikirim.'):h('div',{id:'qc-form'},morningForm(qcMachine))),
 card(h('h2',{},'Laporan QC pagi'),table([['Waktu',r=>dt(r.at)],['Mesin',r=>MACHINES[r.machine].n],['Operator',r=>r.by],['Hasil',r=>r.ng.length?h('span',{},h('span',{class:'tag bad'},r.ng.length+' tidak sesuai'),h('br'),h('span',{class:'small'},r.note+'. Tindakan: '+r.action)):h('span',{class:'tag ok'},'Semua OK')],['Foto',r=>h('div',{class:'thumbs'},r.photos.map(photoView))],['Status',r=>h('span',{class:'tag '+QC_STATE[r.status][1]},QC_STATE[r.status][0].replace('QC pagi: ',''))],['Persetujuan leader',qcApproval]],reports,'Belum ada laporan')),
 h('h2',{class:'mt'},'Inspeksi hasil cetak'),wait.length?wait.map(o=>{const c=checklist(QC_CHECKS[o.service]),rj=h('input',{type:'number',min:0,step:'0.01',placeholder:'Reject (m)','aria-label':'Meter reject',style:'width:110px'});
  return card(h('div',{class:'row'},h('h3',{},o.id+' · '+o.customer),svcTag(o.service)),h('p',{},itemsText(o)+' · '+num(meterOf(o))+' m'+(o.process?' · '+o.process:'')),o.service==='sub'?h('p',{class:'small muted'},'Butir QC sublim masih usulan, menunggu SOP final.'):null,acting?[c.view,h('div',{class:'row mt'},h('button',{class:'pri',onclick:ev=>{const b=ev.currentTarget;if(!c.all()){c.checkAll();b.textContent='Klik lagi: selesai QC';return toast('Semua butir dicentang. Periksa lagi, lalu klik sekali lagi untuk menyelesaikan QC.');}act(ev,()=>api('POST',`/api/orders/${o.dbId}/qc`,{pass:true,checks:c.values()}),'Lolos QC. Lanjut kemas dan label.');}},'Lolos QC'),rj,h('button',{class:'d',onclick:ev=>{if(!(Number(rj.value)>0))return toast('Isi meter reject.');act(ev,()=>api('POST',`/api/orders/${o.dbId}/qc`,{pass:false,reject_m:Number(rj.value)}),'Reject dicatat di Log QC. Masuk antrian cetak ulang, lalu QC ulang.');}},'Tidak lolos'))]:null);}):card(h('p',{},'Tidak ada hasil menunggu QC.')),
 h('h2',{class:'mt'},'Kemas dan label'),card(table([['Order',o=>o.id+' · '+o.customer],['Layanan',o=>svcTag(o.service)],['Aksi',o=>acting?h('button',{class:'pri',onclick:ev=>act(ev,()=>api('POST',`/api/orders/${o.dbId}/pack`,{}),'Ditempatkan di area siap kirim.')},'Sudah dikemas dan berlabel'):'Menunggu petugas']],pack,'Tidak ada yang perlu dikemas'))];};

V.serah=()=>[h('h1',{},'Goods Issue'),h('p',{class:'muted'},'Setiap serah terima mendapat nomor Goods Issue (GI-TanggalUrut) yang bisa dicetak atau disimpan sebagai PDF.'),card(table([['Order',o=>o.id+' · '+o.customer],['Rincian',detailText],['Ambil di',o=>o.store==='-'?'Workshop Tigalapan Grafika':o.store],['Layanan',o=>svcTag(o.service)],['Bayar',payTag],['Penerima',o=>{if(!is('cs','spv','gudang'))return'-';const n=h('input',{placeholder:'Nama penerima','aria-label':'Nama penerima'});return h('div',{class:'row'},n,h('button',{class:'pri',onclick:ev=>{if(!n.value.trim())return toast('Isi nama penerima.');act(ev,()=>api('POST',`/api/orders/${o.dbId}/handover`,{receiver:n.value}),r=>'Diserahkan. Nomor Goods Issue '+r.gi_no+'.');}},'Serahkan'));}]],S.orders.filter(o=>o.status==='siap'),'Belum ada hasil siap diambil')),
 card(h('h2',{},'Riwayat Goods Issue'),table([['No. Goods Issue',o=>o.giNo||'-'],['Order',o=>o.id+' · '+o.customer],['Rincian',detailText],['Penerima',o=>o.receiver||'-'],['Waktu',o=>o.handed?dt(o.handed):'-'],['Cetak',o=>o.giNo?h('button',{onclick:()=>printGI(o)},icon('file'),'Cetak PDF'):'']],S.orders.filter(o=>o.status==='selesai').sort((a,b)=>(b.handed||0)-(a.handed||0)).slice(0,100),'Belum ada serah terima'))];

V.bayar=()=>{const record=is('fat')||(is('cs')&&S.api>=20),open=live().filter(o=>paidOf(o)<o.total);
 const met=sel('Metode pembayaran',['Transfer','QRIS','Tunai'].map(x=>[x,x]),{style:'width:auto'});
 const mk=S.api>=19,mn=S.moka,refs={},refIn=o=>refs[o.dbId]||(refs[o.dbId]=h('input',{placeholder:'No. nota Moka','aria-label':'Nomor nota Moka order '+o.id,maxlength:40,style:'width:11em',list:mn?'moka-notes':null}));
 const freeNotes=(mn?.notes||[]).filter(n=>!n.matched&&!n.refunded),mokaList=mn?h('datalist',{id:'moka-notes'},freeNotes.map(n=>h('option',{value:n.no},[n.customer,money(n.dtf),n.items.map(i=>i.name+' x'+i.qty).join(', ')].filter(Boolean).join(' · ')))):null;
 const unpaid=S.orders.flatMap(o=>o.pay.filter(p=>!p.moka&&p.at>=Date.now()-14*864e5).map(p=>({o,p})));
 const mokaCard=()=>!mn?null:card(h('div',{class:'row'},h('h2',{},'Nota DTF dari Moka'),mn.configured&&record?h('button',{onclick:ev=>act(ev,()=>api('POST','/api/moka/sync',{}),r=>(r.added?r.added+' nota DTF baru ditarik dari Moka':'Tidak ada nota DTF baru')+(r.orders?', '+r.orders+' order dibuat':'')+(r.settled?', '+r.settled+' lunas':'')+'.')},'Tarik nota Moka sekarang'):null),
  mn.configured?h('p',{class:'small muted'},'Ditarik otomatis tiap 15 menit'+(mn.synced?', terakhir '+dt(mn.synced):'')+'. '+(mn.autoOrder?'Order dibuat otomatis dari nota'+(mn.autoLunas?' dan langsung lunas bila nota sudah dibayar di Moka':'')+'; CS melengkapi file desain di Customer Service Desk.':'Saat Konfirmasi lunas, pilih nomor nota di kolom No. nota Moka.')):h('p',{class:'small muted'},'Sambungan Moka belum diatur. Isi MOKA_ACCESS_TOKEN dan MOKA_OUTLET_IDS di Script properties Apps Script, lalu jalankan pasangSinkronMoka().'),
  h('h3',{},'Belum dicocokkan dengan order ('+freeNotes.length+')'),table([['No. nota',n=>n.no],['Waktu',n=>dt(n.at)],['Outlet',n=>n.outlet||'-'],['Customer',n=>n.customer||'-'],['Item DTF',n=>n.items.map(i=>i.name+' x'+i.qty).join(', ')],['Nominal DTF',n=>money(n.dtf)]],freeNotes,'Semua nota DTF sudah dicocokkan'),
  h('h3',{class:'mt'},'Lunas tanpa nota Moka, 14 hari terakhir ('+unpaid.length+')'),table([['Waktu',x=>dt(x.p.at)],['Order',x=>x.o.id+' · '+x.o.customer],['Nominal',x=>money(x.p.amount)],['Dikonfirmasi oleh',x=>x.p.by]],unpaid.sort((a,b)=>b.p.at-a.p.at),'Semua pembayaran sudah punya nota Moka'));
 const settle=(o,ev)=>act(ev,()=>api('POST',`/api/orders/${o.dbId}/payments`,{amount:o.total-paidOf(o),method:met.value,request_key:uid(),moka_ref:mk?refIn(o).value.trim()||undefined:undefined}),r=>r.released?'Lunas dikonfirmasi. Order masuk antrian cetak.':needsFile(o)?'Lunas dikonfirmasi. Order masuk antrian setelah CS melengkapi file desain.':'Lunas dikonfirmasi. Order menunggu Operator memeriksa file.');
 const all=S.orders.flatMap(o=>o.pay.map(p=>({o,p}))).sort((a,b)=>b.p.at-a.p.at).slice(0,100);
 return[h('h1',{},'Payment'),h('p',{class:'muted'},'Alur: CS menotakan di Moka dan mengirim foto struk ke customer, customer mengirim bukti transfer, CS menekan Konfirmasi lunas, lalu operator mulai cetak. Berlaku untuk semua order: DTF dan Sublim, retail maupun B2B.'+(S.api>=19?' Isi nomor nota Moka agar pembayaran bisa dicocokkan dengan laporan penjualan Moka.':'')),
 card(h('div',{class:'row'},h('h2',{},'Menunggu konfirmasi lunas'),record?h('span',{class:'row'},h('span',{class:'muted small'},'Metode:'),met):null),record?null:h('p',{class:'small muted'},'Konfirmasi lunas dilakukan oleh CS atau FAT.'),
  table([['Order',o=>o.id+' · '+o.customer],['Total',o=>money(o.total)],['Sudah dibayar',o=>money(paidOf(o))],['Status order',stTag],['Aksi',o=>record?h('div',{class:'row'},mk?refIn(o):null,h('button',{class:'pri',onclick:ev=>settle(o,ev)},'Konfirmasi lunas')):h('span',{class:'tag warn'},'Menunggu konfirmasi')]],open.slice().reverse(),'Tidak ada order yang menunggu pembayaran')),
 mokaCard(),mokaList,
 card(h('h2',{},'Status per order'),table([['Order',o=>o.id+' · '+o.customer],['Total',o=>money(o.total)],['Dibayar',o=>money(paidOf(o))],['Sisa',o=>money(o.total-paidOf(o))],['Status',payTag],['Resi',o=>h('button',{onclick:()=>copy(resiText(o),'Pesan resi disalin.')},'Salin resi '+o.track)]],live().slice().reverse())),
 card(h('h2',{},'Riwayat pembayaran'),table([['Waktu',x=>dt(x.p.at)],['Order',x=>x.o.id],['Nominal',x=>money(x.p.amount)],['Metode',x=>x.p.method],...(mk?[['Nota Moka',x=>x.p.moka||'-']]:[]),['Dikonfirmasi oleh',x=>x.p.by]],all,'Belum ada pembayaran'))];};

// ---------- Papan kapasitas: kotak per hari, usulan geser, dan catatan untuk SPV ----------
let papanM='dtf';
// Penggaris jam di atas papan: skala jam efektif standar (09.00-12.00, 13.00-21.30); hari lembur mengikuti kapasitasnya sendiri.
const blocksOfSettings=()=>String(S.workBlocks||'09:00-12:00,13:00-21:30').split(',').map(x=>x.trim().split('-').map(t=>{const[a,b]=t.split(':');return Number(a)*60+Number(b);})).filter(b=>b.length===2&&b[1]>b[0]);
function ruler(){const bl=blocksOfSettings(),total=bl.reduce((a,b)=>a+b[1]-b[0],0),ticks=[];if(!total)return null;let before=0;
 const hhmm=t=>String(Math.floor(t/60)).padStart(2,'0')+'.'+String(t%60).padStart(2,'0');
 // Jam penuh berlabel "09.00", setengah jam berlabel ".30", seperempat jam garis kecil tanpa label.
 for(const[s0,e0]of bl){for(let t=Math.ceil(s0/15)*15;t<=e0;t+=15){const pos=(before+t-s0)/total*100,kind=t%60===0?'h':t%30===0?'m':'q',label=kind==='h'?hhmm(t):kind==='m'?'.'+String(t%60):'',last=ticks[ticks.length-1];
   if(last&&Math.abs(last.pos-pos)<0.01){if(label)last.label+=' | '+hhmm(t);if(kind!=='q')last.kind='h';}else ticks.push({pos,label,kind});}before+=e0-s0;}
 if(ticks.length&&ticks[0].pos>0.01)ticks.unshift({pos:0,label:hhmm(bl[0][0]),kind:'h'});else if(ticks.length){ticks[0].label=hhmm(bl[0][0]);ticks[0].kind='h';}
 return h('div',{class:'brow ruler','aria-hidden':'true'},h('div',{}),h('div',{class:'rule'},ticks.map(t=>h('span',{class:t.kind,style:'left:'+t.pos+'%'},t.label))),h('div',{}));}
const shortNo=n=>String(n||'').split('-').pop();
const dueShort=t=>new Date(t).toLocaleDateString('id-ID',{timeZone:'Asia/Makassar',day:'numeric',month:'short'});
const recentShifts=()=>(S?.shifts||[]).filter(x=>x.at>Date.now()-864e5);
function shiftNotice(){const r=recentShifts();if(!(S?.api>=12)||!r.length||!is('spv','manager'))return null;
 return h('div',{class:'card notice',role:'status'},h('b',{},r.length+' geseran slot dalam 24 jam terakhir. '),'Terakhir oleh '+r[0].by+' untuk '+r[0].id_order+'. ',h('a',{href:'#papan'},'Lihat Capacity Board'));}
// Rincian cetakan di satu kotak: muncul saat kursor diarahkan, difokus, atau diketuk. Server lama belum mengirim s.jobs: dicocokkan dari daftar order.
const segJobs=s=>s.jobs||(s.printed!=null?S.orders.filter(o=>(o.service==='dtf'?'dtf':'cal')===papanM&&o.finished>=s.start&&o.finished<=s.end).sort((a,b)=>a.finished-b.finished).map(o=>({no:o.id,name:o.customer,meter:o.filmM??o.meter,start:o.started<=o.finished?o.started:null,end:o.finished})):s.order_no?[{no:s.order_no,name:s.customer||'',meter:s.meter,start:s.start,end:s.end}]:[]);
let tipBox=null,tipTimer;const tipHide=()=>{clearTimeout(tipTimer);tipBox?.remove();tipBox=null;};
addEventListener('scroll',e=>{if(tipBox&&!(e.target.nodeType===1&&tipBox.contains(e.target)))tipHide();},true);addEventListener('hashchange',tipHide);
addEventListener('keydown',e=>{if(e.key==='Escape')tipHide();});addEventListener('pointerdown',e=>{if(tipBox&&!tipBox.contains(e.target)&&!e.target.closest?.('.seg.has'))tipHide();});
function segTip(s,tip){const list=segJobs(s);if(!list.length)return{title:tip};
 const show=e=>{const el=e.currentTarget;tipHide();const done=s.printed!=null,missing=done?s.count-list.length:0,state=done?'Selesai dicetak':{run:'Sedang dicetak',late:'Melewati batas',sch:'Terjadwal'}[s.kind]||'';
  tipBox=h('div',{class:'segtip',role:'tooltip',onmouseenter:()=>clearTimeout(tipTimer),onmouseleave:tipHide},h('b',{},done?state+': '+s.count+' order · '+num(s.printed)+' m':state),
   h('table',{},h('thead',{},h('tr',{},['Customer','Order','Meter','Jam'].map(t=>h('th',{},t)))),h('tbody',{},list.map(x=>h('tr',{},h('td',{},x.name||'-'),h('td',{},x.no),h('td',{},num(x.meter)+' m'),h('td',{},x.start?hm(x.start)+'–'+hm(x.end):'selesai '+hm(x.end)))))),
   missing>0?h('div',{class:'small muted'},missing+' order lain belum termuat.'):null,!done?h('div',{class:'small muted'},'Batas '+dt(s.due)+(s.unpaid?' · belum lunas':'')):null);
  document.body.append(tipBox);const a=el.getBoundingClientRect(),b=tipBox.getBoundingClientRect(),below=a.bottom+4+b.height<=innerHeight||a.top<b.height+4;
  tipBox.style.left=Math.max(8,Math.min(a.left,innerWidth-b.width-8))+'px';tipBox.style.top=Math.max(8,below?Math.min(a.bottom+4,innerHeight-b.height-8):a.top-b.height-4)+'px';};
 return{class:'seg has '+s.kind+(s.unpaid?' unpaid':''),tabindex:'0','aria-label':tip+'. '+list.map(x=>x.name+' '+x.no+' '+num(x.meter)+' m').join(', '),onmouseenter:show,onclick:show,onfocus:show,onblur:tipHide,onmouseleave:()=>{clearTimeout(tipTimer);tipTimer=setTimeout(tipHide,200);}};}
function segEl(s){const tm=s.start&&s.end?hm(s.start)+'–'+hm(s.end):'';const wide=s.meter>=25,tip=s.printed!=null?'Selesai '+s.count+' order · tercetak '+num(s.printed)+' m'+(tm?' · jam '+tm:''):s.order_no?s.order_no+' · '+(s.customer||'')+' · '+num(s.meter)+' m · batas '+dt(s.due)+(tm?' · jam '+tm:'')+(s.unpaid?' · belum lunas':''):({free:'Kosong ',done:'Selesai ',lost:'Hangus, mesin tidak mencetak ',down:'Maintenance (mesin berhenti) '}[s.kind]||'')+num(s.meter)+' m'+(tm?' · jam '+tm:'');
 const label={free:'Kosong',done:'Selesai',lost:'Hangus',down:'Maintenance'}[s.kind];
 const body=s.order_no?[h('b',{},wide&&s.customer?s.customer:'#'+shortNo(s.order_no)),h('span',{},(wide?'#'+shortNo(s.order_no)+' · ':'')+num(s.meter)+' m'+(wide?' · '+dueShort(s.due):'')+(s.unpaid&&wide?' · belum lunas':'')),s.meter>=18&&tm?h('span',{class:'tm'},tm):null]:[h('span',{},s.meter>=(s.kind==='done'?9:12)?label:''),s.meter>=(s.kind==='done'?9:12)?h('b',{},num(s.printed??s.meter)+' m'):null,s.meter>=18&&tm?h('span',{class:'tm'},tm):null];
 return h('div',{class:'seg '+s.kind+(s.unpaid?' unpaid':''),style:'flex:'+Math.max(s.meter,1)+' 1 0',...segTip(s,tip)},body);}
// Papan yang bisa digulir: 7 hari per tampilan, ke atas riwayat, ke bawah jadwal, tanggal berapa pun termasuk hari libur.
// Hari kerja terdekat memakai S.capacity.board (selalu segar); hari lain diambil dari /api/capacity/board dan disimpan di pv.rows.
const PV_VIEW=7,PV_STEP=14,pv={lo:'',hi:'',top:null,off:0,rows:{},s:null,stale:false,busy:false,error:'',box:null};
const pvIdx=d=>Math.round((Date.parse(d)-Date.parse(pv.lo))/864e5);
const pvLive=(m,d)=>S.capacity.board.find(r=>r.machine===m&&r.day===d);
function pvOpen(day){pv.top=day;pv.off=0;pv.lo=ymdAdd(day,-PV_VIEW);pv.hi=ymdAdd(day,PV_VIEW*2-1);pv.error='';}
addEventListener('hashchange',()=>{if(location.hash!=='#papan')pv.top=null;});
function pvRow(r,day,m){const past=day<S.today,none=t=>h('div',{class:'seg none'},t),y=day.slice(0,4)!==S.today.slice(0,4)?day.slice(0,4):null;
 const body=!r?none(pv.error?'Belum termuat':'Memuat...'):r.closed?(r.segs.length?r.segs.map(x=>segEl({...x,meter:20})):none(past?'Tidak ada produksi':'Belum ada jadwal produksi')):past&&!r.printed&&r.first==null&&!r.segs.some(x=>x.kind==='down')?none(m==='subp'?'Jam cetak per order tidak tersimpan':'Tidak ada produksi'):r.segs.map(segEl);
 return h('div',{class:'brow'+(day===S.today?' now':''),'data-day':day},h('div',{class:'bday'},dayText(day),day===S.today?h('small',{},'Hari ini'):y?h('small',{class:'yr'},y):null,r&&(past?r.first:r.today&&r.first!==undefined)&&m!=='subp'?h('small',{},r.first?'Mulai '+hm(r.first):'Belum cetak'):null),
  h('div',{class:'bbar'},body),
  h('div',{class:'bleft',title:r?.capacity?'Kapasitas sehari penuh: '+num(r.capacity)+' m':null},!r?null:past||(r.closed&&r.printed)?(m==='subp'?null:[h('b',{},num(r.printed||0)+' m'),'tercetak']):[h('b',{},num(r.free)+' m'),'sisa']));}
function pvFill(){const box=pv.box;if(!box)return;const list=[];for(let d=pv.lo;d<=pv.hi;d=ymdAdd(d,1))list.push(pvRow(pvLive(papanM,d)||pv.rows[papanM+d],d,papanM));
 box.replaceChildren(ruler()||h('div',{}),...list);if(box.isConnected)pvPlace();}
const pvStep=()=>pv.box.children[1].offsetHeight+10;
function pvPlace(){pv.box.scrollTop=pvIdx(pv.top)*pvStep()+pv.off;}
function pvScroll(){const box=pv.box;if(!box?.isConnected)return;const step=pvStep(),i=Math.max(0,Math.floor(box.scrollTop/step+0.01)),total=pvIdx(pv.hi)+1;
 pv.top=ymdAdd(pv.lo,i);pv.off=Math.max(0,box.scrollTop-i*step);
 const up=i<3,down=i+PV_VIEW>total-3;if(up)pv.lo=ymdAdd(pv.lo,-PV_STEP);if(down)pv.hi=ymdAdd(pv.hi,PV_STEP);
 if(up||down)pvFill();pvLoad();}
async function pvLoad(){if(pv.busy||pv.error||!pv.top)return;const m=papanM,ends=S.capacity.board.filter(r=>r.machine===m).pop()?.day||S.today;
 let need=daysOf(pv.lo,pv.hi).filter(d=>!pvLive(m,d)&&!pv.rows[m+d]);
 // Jadwal ke depan di luar 7 hari kerja disegarkan hanya bila sedang dilihat.
 if(!need.length&&pv.stale&&ymdAdd(pv.top,PV_VIEW-1)>ends)need=daysOf(pv.lo>ends?pv.lo:ymdAdd(ends,1),pv.hi);
 if(!need.length)return;
 // Yang paling dekat dengan tampilan didahulukan; satu permintaan paling banyak 62 hari berurutan.
 const from=need[need.length-1]<=pv.top?[need[0],ymdAdd(need[need.length-1],-61)].sort().pop():need[0],count=Math.min(62,Math.round((Date.parse(need[need.length-1])-Date.parse(from))/864e5)+1),state=S;
 pv.busy=true;
 try{const d=await api('GET','/api/capacity/board/'+from+'/'+count,undefined,true);for(const r of d.rows)pv.rows[r.machine+r.day]=r;if(need[0]>ends&&state===S)pv.stale=false;}
 catch(e){pv.error=e.message;}
 pv.busy=false;if(!S||location.hash!=='#papan'||!pv.top)return;if(pv.error)return render();pvFill();pvLoad();}
function pvBoard(){if(!pv.top)pvOpen(S.today);
 if(pv.s!==S){pv.s=S;pv.stale=true;pv.error='';for(const k in pv.rows)if(!pv.rows[k].past&&pv.rows[k].day<=S.today)delete pv.rows[k];}
 const jump=d=>{pvOpen(d);pvFill();pvLoad();},date=h('input',{type:'date',value:'','aria-label':'Lihat tanggal',min:'2020-01-01',max:'2099-12-31',onchange:e=>{if(/^20\d\d-/.test(e.target.value))jump(e.target.value);}});
 pv.box=h('div',{class:'board scroll mt',tabindex:'0',role:'region','aria-label':'Papan kapasitas per hari, gulir ke atas untuk riwayat dan ke bawah untuk hari berikutnya',onscroll:pvScroll});pvFill();
 requestAnimationFrame(()=>{if(pv.box?.isConnected&&pv.top){pvPlace();pvLoad();}});
 return[h('div',{class:'row mt'},h('button',{onclick:()=>jump(ymdAdd(pv.top,-PV_VIEW))},'7 hari sebelumnya'),h('button',{onclick:()=>jump(S.today)},'Hari ini'),h('button',{onclick:()=>jump(ymdAdd(pv.top,PV_VIEW))},'7 hari berikutnya'),h('label',{class:'jump'},'Lihat tanggal',date)),
  pv.error?h('p',{class:'small',role:'alert'},'Sebagian hari belum termuat: '+pv.error+' ',h('button',{onclick:()=>{pv.error='';pvFill();pvLoad();render();}},'Coba lagi')):null,pv.box];}
V.papan=()=>{tipHide();const cap=S.capacity;
 if(!cap?.board)return[h('h1',{},'Capacity Board'),card(h('p',{},'Papan kapasitas belum tersedia. Server spreadsheet perlu diperbarui lebih dulu.'))];
 const machines=[...new Set(cap.board.map(r=>r.machine))],cur=machines.includes(papanM)?papanM:machines[0],rows=cap.board.filter(r=>r.machine===cur),scroll=!!S.features?.includes('boardRange');papanM=cur||papanM;
 const booked=rows.reduce((a,r)=>a+r.segs.filter(s=>['run','sch','late'].includes(s.kind)).reduce((b,s)=>b+s.meter,0),0),free=rows.reduce((a,r)=>a+r.free,0),late=new Set(rows.flatMap(r=>r.segs.filter(s=>s.kind==='late').map(s=>s.order_no))).size;
 const metric=(t,v,c)=>h('div',{class:'metric'},h('div',{class:'small muted'},t),h('div',{class:'kpi '+(c||'')},v));
 const chips=h('div',{class:'row'},machines.map(m=>h('button',{class:cur===m?'pri':'','aria-pressed':cur===m?'true':'false',onclick:()=>{papanM=m;render();}},MACHINES[m].n)));
 const lg=(k,t)=>h('span',{class:'lg'},h('i',{class:'sw '+k}),t);
 const custOf=id=>S.orders.find(o=>o.dbId===id)?.customer||'';
 const sug=cap.suggest||[];
 const sugCards=sug.length?sug.map(s=>card(h('div',{class:'row'},h('span',{class:'tag bad'},'Melewati batas'),h('b',{},s.order_no+' · '+custOf(s.id)+' · '+num(s.meter)+' m')),
  h('p',{},'Diperkirakan selesai '+dt(s.finish_now)+', batas '+dt(s.due)+'. Usulan: majukan di depan '+s.moved.map(m=>m.order_no+' ('+num(m.meter)+' m, batas '+dueShort(m.due)+')').join(', ')+'. Selesai menjadi '+dt(s.finish_after)+'; order yang digeser tetap sebelum batasnya.'),
  is('cs','spv')?h('button',{class:'pri',onclick:ev=>act(ev,()=>api('POST','/api/capacity/shift',{order_id:s.id,before_id:s.before}),'Slot digeser. SPV mendapat catatannya.')},'Setujui geser'):h('p',{class:'small muted'},'Persetujuan oleh CS atau SPV.'))):[card(h('p',{},icon('check'),' Tidak ada order yang diperkirakan melewati batasnya.'))];
 const sh=S.shifts||[],rec=recentShifts();
 return[h('h1',{},'Capacity Board'),h('p',{class:'muted'},'Order yang sudah dinotakan mengambil slot kosong paling awal. Slot kuning masih bisa digeser sampai Operator menekan Mulai. Kapasitas dijual 90% dari jam efektif. Jam mulai mengikuti cetak pertama yang sebenarnya, termasuk dari DTF Pro; jam yang lewat tanpa cetak hangus.'),
  shiftNotice(),
  card(chips,cur==='dtf'&&hasDtfMode()?h('p',{class:'small mt'},h('span',{class:'tag'+(S.dtfMode.chosen?'':' warn')},dtfModeText()+(S.dtfMode.chosen?'':' · belum dipilih hari ini')),' ',allowed().includes('qc')?h('a',{href:'#qc'},'Ganti di menu QC'):null):null,h('div',{class:'metrics mt'},metric('Kapasitas terjadwal',num(booked)+' m'),metric('Masih kosong',num(free)+' m','up'),rows[0]?.lost!=null?metric('Hangus hari ini',num(rows[0].lost)+' m',rows[0].lost?'down':''):null,metric('Melewati batas',late?late+' order':'Tidak ada',late?'down':'')),
   h('div',{class:'blegend mt'},lg('free','Kosong'),lg('sch','Terjadwal, belum dimulai'),lg('run','Sedang berjalan'),lg('late','Melewati batas'),lg('unpaid','Garis putus: belum lunas'),lg('done','Selesai dicetak'),lg('lost','Hangus: mesin tidak mencetak'),lg('down','Maintenance')),
   scroll&&cur?pvBoard():h('div',{class:'board mt'},ruler(),rows.map(r=>h('div',{class:'brow'},h('div',{class:'bday'},dayText(r.day),r.today?h('small',{},'Hari ini'):null,r.today&&r.first!==undefined&&r.machine!=='subp'?h('small',{},r.first?'Mulai '+hm(r.first):'Belum cetak'):null),h('div',{class:'bbar'},r.segs.map(segEl)),h('div',{class:'bleft'},h('b',{},num(r.free)+' m'),'sisa'))))),
  h('h2',{},'Usulan geser slot'),h('p',{class:'small muted'},'Sistem hanya mengusulkan. Order yang sedang berjalan atau berprioritas SPV tidak digeser.'),...sugCards,
  card(h('h2',{},'Catatan geser slot'+(rec.length?' ('+rec.length+' dalam 24 jam)':'')),table([['Waktu',x=>dt(x.at)],['Oleh',x=>x.by],['Perubahan',x=>x.reason]],sh,'Belum ada geseran'))];};
{const dash=V.dashboard;V.dashboard=()=>{const r=dash(),n=shiftNotice();return n?[n,...(Array.isArray(r)?r:[r])]:r;};}
// Mesin yang sedang maintenance tampil paling atas di Dashboard.
function maintNotice(){const list=S?.api>=32?(S.maintenance||[]).filter(x=>x.end==null):[];if(!list.length)return null;
 return h('div',{class:'card notice',role:'status'},list.map(x=>h('div',{},h('span',{class:'tag bad'},'Maintenance'),' ',h('b',{},MACHINES[x.machine]?.n||x.machine),' · '+x.cause+' · sejak '+clock(x.start)+', perkiraan selesai '+dt(x.expect)+'. Estimasi antrian sudah digeser. ')),h('a',{href:'#produksi'},'Buka Production Board'));}
{const dash=V.dashboard;V.dashboard=()=>{const r=dash(),n=maintNotice();return n?[n,...(Array.isArray(r)?r:[r])]:r;};}

// ---------- Inventory per roll / kemasan ----------
let stockTab='ringkas',stockSku='',grDone=null;
const qtyText=(n,unit)=>num3(n)+' '+(unit==='meter'?'m':unit);
// Jenis SKU: bahan baku (rm), barang jadi (fg), jasa (svc). Barang jadi dan jasa sama namanya dengan item di Moka.
const SKU_KIND={rm:'Raw Material',fg:'Finish Good',svc:'Jasa'},catOf=k=>(k.svc==='dtf'||k.machine==='dtf'?'DTF':'Sublim')+' '+SKU_KIND[k.kind||'rm'],isRm=k=>!k.kind||k.kind==='rm',kindTag=k=>isRm(k)?null:h('span',{class:'tag'},SKU_KIND[k.kind]);
const num3=n=>Number(n).toLocaleString('id-ID',{maximumFractionDigits:3});
const skuOf=c=>S.skus.find(k=>k.code===c)||{code:c,name:c,unit:''};
const lotTag=l=>h('span',{class:'tag '+({tersedia:'ok',menunggu:'warn',habis:''})[l.status]},l.status==='menunggu'?'Menunggu put away':l.status);
const numInput=(aria,extra={})=>h('input',{type:'number',min:0,step:'0.001',inputmode:'decimal','aria-label':aria,placeholder:'0',...extra});
const lotColumns=[['ID roll',l=>h('b',{},l.lot)],['SKU',l=>h('span',{},l.sku,h('br'),h('span',{class:'small muted'},skuOf(l.sku).name))],['No GR',l=>l.batch],['Sisa',l=>qtyText(l.left,skuOf(l.sku).unit)+' dari '+num3(l.initial)],['Bin',l=>S.film?.loaded?.lot===l.lot?h('span',{class:'tag ok'},'Mesin DTF'):l.status==='habis'?'-':l.bin||'-'],['GR',l=>h('span',{},dt(l.at),h('br'),h('span',{class:'small muted'},l.supplier+(l.doc?' · '+l.doc:'')+' · '+l.by))],['Status',lotTag]];
const binSelect=aria=>sel(aria,[['','Pilih bin'],...S.bins.map(b=>[b.code,b.code+(b.note?' · '+b.note:'')])],{style:'width:auto'});
// Urutan tab Stok dan CSV: Raw Material, Finish Good, lalu Jasa; di dalamnya urut kode SKU.
const KIND_RANK={rm:0,fg:1,svc:2},skuSorted=()=>S.skus.slice().sort((a,b)=>(KIND_RANK[a.kind||'rm']-KIND_RANK[b.kind||'rm'])||(a.code<b.code?-1:a.code>b.code?1:0));
// SKU jasa tidak punya stok: tampilkan terjual hari ini dan bulan ini dari order (MAKLON DTF dalam cm, 1 m Moka = 100 cm).
const soldView=k=>{const x=S.sold?.[k.code];if(!x)return h('span',{class:'small muted'},'Jasa, tanpa stok');return h('span',{class:'small'},h('b',{},'Terjual hari ini '+qtyText(x.today,k.unit)),' ('+x.todayN+' order)',h('br'),'Bulan ini '+qtyText(x.month,k.unit)+' ('+x.monthN+' order)');};
function stockSummary(){const rows=skuSorted(),open=l=>l.status!=='habis',of=k=>S.lots.filter(l=>l.sku===k.code&&open(l));
 const list=S.lots.filter(l=>l.sku===stockSku).sort((a,b)=>Number(a.status==='habis')-Number(b.status==='habis')),openCount=list.filter(open).length;
 return[card(h('div',{class:'row'},h('h2',{style:'margin:0;flex:1'},'Stok per SKU'),h('button',{class:'pri',onclick:()=>downloadStock(of)},'Unduh Excel (CSV)')),table([['SKU',k=>h('span',{},h('b',{},k.code),h('br'),h('span',{class:'small muted'},k.name))],['Kategori',k=>h('span',{class:'tag'},catOf(k))],['Tersedia',k=>k.kind==='svc'?'-':h('b',{},qtyText(k.stock,k.unit))],['Terbooking',k=>{const b=S.materials?.booked?.[k.code];return b?qtyText(b,k.unit):'-';}],['Bebas',k=>k.kind==='svc'?'-':qtyText(Math.max(0,Math.round((k.stock-(S.materials?.booked?.[k.code]||0))*1000)/1000),k.unit)],['Menunggu put away',k=>{const w=of(k).filter(l=>l.status==='menunggu').reduce((a,l)=>a+l.left,0);return w?qtyText(w,k.unit):'-';}],['Roll / kemasan',k=>of(k).length],['Bin',k=>[...new Set(of(k).map(l=>l.bin).filter(Boolean))].join(', ')||'-'],['Minimum',k=>k.reorder>0?'Ajukan saat sisa '+k.reorder+' '+reorderUnit(k):k.min?qtyText(k.min,k.unit):'-'],['Status',k=>k.kind==='svc'||(k.kind==='fg'&&S.sold?.[k.code])?soldView(k):reorderOf(k)?reorderTag(k):!k.stock&&!of(k).length?h('span',{class:'tag'},'Kosong'):h('span',{class:'tag '+(k.min&&k.stock<=k.min?'bad':'ok')},k.min&&k.stock<=k.min?'Di bawah minimum':'Aman')],['Rincian',k=>h('button',{onclick:()=>{stockSku=stockSku===k.code?'':k.code;render();if(stockSku)document.getElementById('rollcard')?.scrollIntoView({behavior:'smooth',block:'start'});}},stockSku===k.code?'Tutup':'Lihat roll')]],rows,'Belum ada SKU')),
  stockSku?h('div',{id:'rollcard'},card(h('h2',{},'Roll '+stockSku+' · '+skuOf(stockSku).name),h('p',{class:'small muted'},openCount+' roll / kemasan masih ada'+(list.length>openCount?', '+(list.length-openCount)+' sudah habis (riwayat terbaru).':'.')),table(lotColumns,list,'Belum ada roll untuk SKU ini. Lakukan GR di tab GR, lalu put away.'))):null];}
// Stok per SKU dan rincian roll yang belum habis, satu file CSV.
function downloadStock(of){const booked=c=>S.materials?.booked?.[c]||0,unitOf=u=>u==='meter'?'m':u,low=k=>k.min&&k.stock<=k.min,status=k=>k.kind==='svc'?(S.sold?.[k.code]?'Terjual hari ini '+S.sold[k.code].today+' '+unitOf(k.unit)+', bulan ini '+S.sold[k.code].month+' '+unitOf(k.unit):'Jasa, tanpa stok'):reorderOf(k)?REORDER_TAG[reorderOf(k)][0]:low(k)?'Di bawah minimum':'Aman';
 downloadSheets('Tigalapan-Grafika-stok-'+S.today+'.csv',['Tigalapan Grafika Print Hub - Stok SKU','Diunduh '+new Date().toLocaleString('id-ID')],[
  ['Stok per SKU',['SKU','Kategori','Nama','Satuan','Tersedia','Terbooking','Bebas','Menunggu put away','Roll / kemasan','Bin','Minimum','Titik pengajuan (botol / pack / meter)','Status'],skuSorted().map(k=>[k.code,catOf(k),k.name,unitOf(k.unit),k.stock,booked(k.code),Math.max(0,Math.round((k.stock-booked(k.code))*1000)/1000),of(k).filter(l=>l.status==='menunggu').reduce((a,l)=>a+l.left,0),of(k).length,[...new Set(of(k).map(l=>l.bin).filter(Boolean))].join(', '),k.min||0,k.reorder||'',status(k)])],
  ['Rincian roll',['ID roll','SKU','Nama','Batch','Sisa','Awal','Satuan','Bin','Status','Diterima','Supplier','Keterangan'],S.lots.filter(l=>l.status!=='habis').map(l=>{const k=skuOf(l.sku);return[l.lot,l.sku,k.name,l.batch,l.left,l.initial,unitOf(k.unit),l.bin||'',l.status,dt(l.at),l.supplier,l.doc||''];})]]);}
// No GR otomatis: GRRM + tanggal (YYMMDD) + urutan hari itu. Server membuat nomornya (api>=22); ini perkiraan untuk ditampilkan.
const grNext=()=>{const d=S.today||new Date().toISOString().slice(0,10),pre='GRRM'+d.slice(2,4)+d.slice(5,7)+d.slice(8,10)+'-';const n=S.lots.reduce((a,l)=>String(l.batch||'').startsWith(pre)?Math.max(a,Number(String(l.batch).slice(pre.length))||0):a,0)+1;return pre+String(n).padStart(2,'0');};
const packName=u=>u==='meter'?'roll':u==='ml'?'botol':u==='gram'?'pack':'kemasan';
function stockGR(){const requestKey=uid(),auto=grNext(),sku=sel('SKU',[['','Pilih SKU'],...S.skus.filter(k=>k.kind!=='svc').map(k=>[k.code,k.code+' · '+k.name+' ('+k.unit+')'+(k.pack?' · 1 '+packName(k.unit)+' = '+num3(k.pack)+' '+k.unit:'')])]),batch=h('input',{placeholder:'Otomatis: '+auto,autocapitalize:'characters','aria-label':'No GR'}),rolls=h('input',{type:'number',min:1,step:1,value:1,inputmode:'numeric'}),qty=numInput('Isi per kemasan'),supplier=h('input',{}),doc=h('input',{placeholder:'mis. SJ 0123 · diterima Andi',maxlength:150}),info=h('p',{class:'small muted'});
 let typed=false;qty.addEventListener('input',()=>{typed=true;});
 sku.addEventListener('change',()=>{const k=skuOf(sku.value);if(k.pack&&(!typed||!qty.value)){qty.value=k.pack;typed=false;}hint();});
 const hint=()=>{const k=sku.value?skuOf(sku.value):{},unit=k.unit||'',n=Number(rolls.value)||0,q=Number(qty.value)||0,total=n*q;info.textContent=total?'Total diterima '+n+' '+packName(unit)+' x '+qtyText(q,unit)+' = '+qtyText(total,unit)+'. Setiap '+packName(unit)+' mendapat ID sendiri.'+(k.pack&&q!==k.pack?' Perhatian: isi standar Master SKU '+qtyText(k.pack,unit)+'.':''):sku.value&&!k.pack?'Isi standar per kemasan SKU ini belum diatur di Master SKU. Isi manual dalam satuan '+unit+'.':'Pilih SKU; isi per kemasan terisi otomatis dari Master SKU.';};
 for(const e of[rolls,qty])e.addEventListener('input',hint);hint();
 const send=ev=>{if(!sku.value||!(Number(qty.value)>0)||!supplier.value.trim())return toast('Isi SKU, isi per kemasan, dan supplier.');
  const no=batch.value.trim().toUpperCase()||(S.api>=22?undefined:auto),n=Number(rolls.value),q=Number(qty.value),k=skuOf(sku.value);
  if(k.pack&&q!==k.pack&&!confirm('Isi per kemasan '+qtyText(q,k.unit)+', berbeda dari standar '+qtyText(k.pack,k.unit)+'. Lanjut simpan?'))return;
  act(ev,async()=>{const r=await api('POST','/api/stock/gr',{request_key:requestKey,sku:sku.value,batch:no,rolls:n,qty:q,supplier:supplier.value,doc_no:doc.value.trim()||undefined});grDone={no:r.batch||no,lots:r.lots};},'GR tersimpan. Lanjutkan put away.');};
 return[grDone?card(h('h3',{},'GR tersimpan'+(grDone.no?' · No GR '+grDone.no:'')),h('p',{},'ID roll / kemasan: '+grDone.lots.join(', ')),h('p',{class:'small muted'},'Tulis ID ini pada label, lalu simpan ke rak.'),h('button',{class:'pri',onclick:()=>{stockTab='putaway';grDone=null;render();}},'Lanjut put away')):null,
  card(h('h2',{},'Penerimaan barang (GR)'),h('div',{class:'f'},lab('SKU',sku),lab('No GR (kosongkan = otomatis)',batch),lab('Jumlah roll / botol / kemasan',rolls),lab('Isi per kemasan (otomatis dari Master SKU)',qty),lab('Supplier',supplier),lab('Keterangan (No SJ, penerima)',doc)),info,h('button',{class:'pri',onclick:send},'Simpan GR'),S.skus.length?null:h('p',{},'Daftarkan SKU di tab Master dahulu.')),
  grFixCard()];}
// Koreksi isi GR yang salah input: isi awal dan sisa bergeser sebesar selisihnya, tercatat di kartu stok sebagai "Koreksi GR".
let fixLot='';
function grFixCard(){if(!(S.api>=22))return null;const list=S.lots.filter(l=>l.status!=='habis').slice().sort((a,b)=>b.at-a.at);if(!list.length)return null;
 if(!list.some(l=>l.lot===fixLot))fixLot=list[0].lot;
 const lot=list.find(l=>l.lot===fixLot),k=skuOf(lot.sku),same=list.filter(l=>l.batch===lot.batch&&l.sku===lot.sku&&l.initial===lot.initial),mine=is('gudang','spv','manager','master')||lot.by===me?.code;
 const pick=sel('Roll yang dikoreksi',list.map(l=>[l.lot,l.lot+' · '+l.sku+' '+skuOf(l.sku).name+' · isi '+qtyText(l.initial,skuOf(l.sku).unit)+(l.left!==l.initial?' (sisa '+qtyText(l.left,skuOf(l.sku).unit)+')':'')]),{value:fixLot,onchange:e=>{fixLot=e.target.value;render();}});
 const right=numInput('Isi yang benar',{value:k.pack&&k.pack!==lot.initial?k.pack:''}),all=h('input',{type:'checkbox',checked:same.length>1}),why=h('input',{placeholder:'mis. salah ketik, seharusnya 1000 ml','aria-label':'Alasan koreksi'});
 return card(h('h2',{},'Koreksi isi GR'),h('p',{class:'small muted'},'Untuk isi yang salah input saat GR (mis. tinta diisi 2000 ml, seharusnya 1000 ml). Isi awal dan sisa disesuaikan, tercatat di Kartu stok sebagai "Koreksi GR". Gudang, SPV, dan Manager bisa mengoreksi semua roll; peran lain hanya GR miliknya.'),
  h('div',{class:'f'},lab('Roll / kemasan',pick),lab('Isi awal yang benar ('+k.unit+')',right),lab('Alasan',why)),
  h('p',{class:'mt'},h('b',{},lot.lot),' · No GR '+lot.batch+' · isi awal '+qtyText(lot.initial,k.unit)+' · sisa '+qtyText(lot.left,k.unit)+' · diterima '+lot.by),
  same.length>1?h('label',{class:'row',style:'gap:6px'},all,'Koreksi juga '+(same.length-1)+' kemasan lain di No GR '+lot.batch+' dengan isi yang sama'):null,
  mine?null:h('p',{class:'small muted'},'GR ini dibuat oleh '+lot.by+'. Minta Gudang, SPV, atau Manager untuk mengoreksi.'),
  h('button',{class:'mt',onclick:ev=>{const q=Number(right.value);if(!(q>0)||!why.value.trim())return toast('Isi angka yang benar dan alasannya.');if(q===lot.initial)return toast('Isi sudah '+qtyText(q,k.unit)+'.');
   const lots=all.checked&&same.length>1?same.map(l=>l.lot):[lot.lot];
   if(!confirm('Ubah isi '+lots.length+' kemasan dari '+qtyText(lot.initial,k.unit)+' menjadi '+qtyText(q,k.unit)+'?'))return;
   act(ev,()=>api('POST','/api/stock/fix',{lots,qty:q,note:why.value.trim()}),r=>r.fixed+' kemasan dikoreksi. Lihat Kartu stok.');}},'Simpan koreksi'));}
// Put away massal: centang banyak roll, pilih satu bin, satu klik. Server baru (features putawayMany) menyimpan semua roll dalam satu
// permintaan; server lama dipanggil per roll.
let paSel=new Set(),paSku='',paBin='';
function putawayBulk(wait,place){
 const ids=new Set(wait.map(l=>l.lot));for(const x of[...paSel])if(!ids.has(x))paSel.delete(x);
 if(paBin&&!S.bins.some(b=>b.code===paBin))paBin='';
 const skus=[...new Set(wait.map(l=>l.sku))],shown=wait.filter(l=>!paSku||l.sku===paSku),allOn=shown.length>0&&shown.every(l=>paSel.has(l.lot));
 const all=h('input',{type:'checkbox','aria-label':'Pilih semua',checked:allOn,onchange:e=>{shown.forEach(l=>e.target.checked?paSel.add(l.lot):paSel.delete(l.lot));render();}});
 const bin=binSelect('Bin tujuan put away massal');bin.value=paBin;bin.onchange=()=>{paBin=bin.value;};
 const n=paSel.size;
 const go=h('button',{class:'pri',disabled:!n,onclick:async ev=>{
  if(!bin.value)return toast('Pilih bin tujuan.');
  const lots=wait.filter(l=>paSel.has(l.lot)).map(l=>l.lot),b=ev.currentTarget,to=bin.value;let done=0,err=null;
  b.disabled=true;b.classList.add('wait');
  if(S.features?.includes('putawayMany')){b.textContent='Menyimpan '+lots.length+' roll...';
   return act(null,async()=>{const r=await api('POST','/api/stock/putaway',{lots,bin:to});paSel.clear();return r;},r=>(r?.count||lots.length)+' roll disimpan di bin '+to+'.')
    .finally(()=>{if(b.isConnected){b.disabled=false;b.classList.remove('wait');}});}
  for(const lot of lots){b.textContent='Menyimpan '+(done+1)+' / '+lots.length+'...';
   try{await api('POST','/api/stock/putaway',{lot,bin:to});done++;paSel.delete(lot);}catch(e){err=e;break;}}
  try{await load();}catch(e){}render();
  if(err){err.message=done+' dari '+lots.length+' roll sudah disimpan di '+to+'. Sisanya belum: '+err.message;oops(err);}
  else toast(done+' roll disimpan di bin '+to+'.');}},n?'Put away '+n+' roll terpilih':'Put away terpilih');
 return card(h('h2',{},'Menunggu put away'),
  wait.length?h('div',{},h('p',{class:'small muted'},'Centang roll yang disimpan di rak yang sama (atau Pilih semua), pilih bin, lalu klik sekali. Bisa juga per roll di kolom kanan.'),
   h('div',{class:'row'},skus.length>1?sel('Saring SKU',[['','Semua SKU ('+wait.length+')'],...skus.map(c=>[c,c+' · '+skuOf(c).name+' ('+wait.filter(l=>l.sku===c).length+')'])],{style:'width:auto',value:paSku,onchange:e=>{paSku=e.target.value;render();}}):null,
    h('label',{class:'row',style:'gap:6px;margin:0'},all,'Pilih semua'+(paSku?' SKU ini':'')),bin,go,n?h('button',{onclick:()=>{paSel.clear();render();}},'Batal pilih'):null)):null,
  table([[h('span',{},'Pilih'),l=>h('input',{type:'checkbox','aria-label':'Pilih '+l.lot,checked:paSel.has(l.lot),onchange:e=>{e.target.checked?paSel.add(l.lot):paSel.delete(l.lot);render();}})],['ID roll',l=>h('b',{},l.lot)],['SKU',l=>l.sku+' · '+skuOf(l.sku).name],['Isi',l=>qtyText(l.left,skuOf(l.sku).unit)],['Diterima',l=>dt(l.at)],['Simpan ke bin (per roll)',l=>place(l,'Put away')]],shown,'Semua barang sudah di rak.'));}
function stockPutaway(){const wait=S.lots.filter(l=>l.status==='menunggu'),placed=S.lots.filter(l=>l.status==='tersedia');
 const place=(l,label)=>{const bin=binSelect('Bin untuk '+l.lot);return h('div',{class:'row'},bin,h('button',{class:'pri',onclick:ev=>{if(!bin.value)return toast('Pilih bin.');act(ev,()=>api('POST','/api/stock/putaway',{lot:l.lot,bin:bin.value}),l.lot+' disimpan di bin '+bin.value+'.');}},label));};
 const move=sel('Roll yang dipindah',[['','Pilih roll'],...placed.map(l=>[l.lot,l.lot+' · '+l.sku+' · bin '+l.bin])],{style:'width:auto'}),to=binSelect('Bin tujuan');
 return[S.bins.length?null:card(h('p',{},'Belum ada bin. Daftarkan di tab Master (peran Gudang atau SPV).')),
  putawayBulk(wait,place),
  card(h('h2',{},'Pindah bin'),h('div',{class:'row'},move,to,h('button',{onclick:ev=>{if(!move.value||!to.value)return toast('Pilih roll dan bin tujuan.');act(ev,()=>api('POST','/api/stock/putaway',{lot:move.value,bin:to.value}),'Roll dipindahkan.');}},'Pindahkan')))];}
let useLot='';
const REASONS=['Test nozzle','Test print','Sisa PET film habis print dalam 1 roll 45 cm','Gulungan pertama PET film baru terdapat perekat','Test print jam istirahat agar head tidak kering (tiap 15 menit)','Kalibrasi mesin bergeser','Tinta meleleh','Tidak lolos QC','Permintaan cetak ulang store karena baju reject','Refund customer'];
const reasonList=()=>h('datalist',{id:'alasan'},REASONS.map(x=>h('option',{value:x})));
function reclassCard(){if(!(S.api>=11))return null;const list=(S.orders||[]).filter(o=>['qc','packing','siap','selesai'].includes(o.status)).slice().reverse();
 const order=sel('Order hasil produksi',[['','Pilih order'],...list.map(o=>[o.id,o.id+' · '+o.customer+' · '+num(o.meter)+' m'])]),type=sel('Jenis',[['Reject','Reject'],['Refund','Refund']]),meter=numInput('Meter dipindahkan'),why=h('input',{list:'alasan',placeholder:'Alasan','aria-label':'Alasan reject atau refund'});
 return card(h('h2',{},'Reject atau refund dari hasil produksi'),h('p',{class:'small muted'},'Memindahkan meter dari Produksi ke Reject atau Refund agar yield benar. Stok roll tidak berubah.'),reasonList(),h('div',{class:'f'},lab('Order',order),lab('Jenis',type),lab('Meter',meter),lab('Alasan',why)),h('button',{class:'mt',onclick:ev=>{if(!order.value||!(Number(meter.value)>0)||!why.value.trim())return toast('Pilih order, isi meter dan alasan.');act(ev,()=>api('POST','/api/stock/reclass',{order_no:order.value,type:type.value,meter:Number(meter.value),reason:why.value}),'Tercatat sebagai '+type.value+'.');}},'Pindahkan'));}
function stockUse(){const list=S.lots.filter(l=>l.status==='tersedia');if(!list.length)return[card(h('p',{},'Belum ada roll tersedia. Lakukan GR dan put away dahulu.')),reclassCard()];
 if(!list.some(l=>l.lot===useLot))useLot=list[0].lot;
 const lot=list.find(l=>l.lot===useLot),k=skuOf(lot.sku),requestKey=uid(),unit=k.unit==='meter'?'m':k.unit,rest=h('div',{class:'total',role:'status'});
 const pick=sel('Roll',list.map(l=>[l.lot,l.lot+' · '+l.sku+' '+skuOf(l.sku).name+' · bin '+l.bin+' · sisa '+qtyText(l.left,skuOf(l.sku).unit)]),{value:useLot,onchange:e=>{useLot=e.target.value;render();}});
 const parts=[['produksi','Produksi'],['test','Test print'],['reject','Reject'],['waste','Waste'],...(S.api>=11?[['refund','Refund']]:[])].map(([key,t])=>({key,t,el:numInput(t)}));
 const order=sel('Order',[['','Tanpa order'],...(S.orders||[]).filter(o=>!['selesai','ditolak'].includes(o.status)).map(o=>[o.id,o.id+' · '+o.customer])]),note=h('input',{placeholder:'mis. 10 cm untuk test print',list:'alasan'});
 const total=()=>parts.reduce((a,p)=>a+(Number(p.el.value)||0),0),calc=()=>{const left=Math.round((lot.left-total())*1000)/1000;rest.textContent='Sisa setelah dicatat: '+qtyText(left,k.unit);rest.style.color=left<0?'var(--bad)':'';};
 parts.forEach(p=>p.el.addEventListener('input',calc));calc();
 const send=ev=>{if(!(total()>0))return toast('Isi minimal satu jumlah pemakaian.');if(total()>lot.left+1e-9)return toast('Pemakaian melebihi sisa roll.');
  if(parts.slice(2).some(p=>Number(p.el.value)>0)&&!note.value.trim())return toast('Isi keterangan untuk reject, refund, atau waste.');
  act(ev,()=>api('POST','/api/stock/use',{request_key:requestKey,lot:lot.lot,order_no:order.value||undefined,note:note.value||undefined,...Object.fromEntries(parts.map(p=>[p.key,Math.round((Number(p.el.value)||0)*1000)/1000]))}),r=>'Tercatat. Sisa '+lot.lot+': '+qtyText(r.left,k.unit)+'.');};
 const why=h('input',{placeholder:'Keterangan (opsional)','aria-label':'Keterangan habis'}),actual=numInput('Sisa aktual',{style:'width:130px'}),reason=h('input',{placeholder:'Alasan opname','aria-label':'Alasan opname'});
 const isFilm=S.api>=17&&(S.mainSkus?.dtf||[]).includes(lot.sku),onMachine=isFilm&&S.film?.loaded?.lot===lot.lot;
 const filmNote=isFilm?h('div',{class:'card notice'+(onMachine?' bad':'')},h('b',{},onMachine?'Roll ini sedang terpasang di mesin DTF. ':'PET film DTF: '),'Pemakaian harian (cek nozzle, test print, reject, roll habis) dan potongan order dicatat di ',h('a',{href:'#produksi'},'Production Board, panel PET film'),'. Tab ini hanya untuk koreksi di luar mesin; mencatat pemakaian yang sama di sini akan memotong stok dua kali.'):null;
 return[reasonList(),filmNote,card(h('h2',{},'Catat pemakaian'),h('div',{class:'f'},lab('Roll / kemasan yang dipakai',pick)),h('p',{class:'mt'},h('b',{},lot.lot),' · '+k.name+' · batch '+lot.batch+' · bin '+lot.bin+' · sisa '+qtyText(lot.left,k.unit)),
   h('div',{class:'f'},parts.map(p=>lab(p.t+' ('+unit+')',p.el)),lab('Order (opsional)',order),lab('Keterangan',note)),h('div',{class:'mt'},rest),h('button',{class:'pri mt',onclick:send},'Catat pemakaian')),
  card(h('h2',{},'Tandai habis'),h('p',{class:'small muted'},'Untuk tinta, powder, kertas pelindung, atau sisa ujung roll. Seluruh sisa '+qtyText(lot.left,k.unit)+' dikeluarkan dari stok.'),h('div',{class:'row'},why,h('button',{class:'d',onclick:ev=>{if(confirm('Tandai '+lot.lot+' habis?'))act(ev,()=>api('POST','/api/stock/empty',{lot:lot.lot,note:why.value||undefined}),lot.lot+' ditandai habis.');}},'Tandai habis'))),
  S.pages?.includes('cycle')||is('spv')?card(h('h2',{},'Stock opname'),h('p',{class:'small muted'},'Stock opname diganti Cycle Count: roll ditimbang dan selisihnya diposting oleh FAT / SPV / Manager.'),S.pages?.includes('cycle')?h('button',{onclick:()=>goto('cycle')},'Buka Cycle Count'):null):null,reclassCard()];}
let ledgerFind='';
function stockLedger(){const body=h('div'),find=h('input',{value:ledgerFind,placeholder:'Cari ID roll, SKU, atau order','aria-label':'Cari kartu stok',style:'max-width:320px'});
 const draw=()=>{const q=ledgerFind.trim().toLowerCase(),rows=S.ledger.filter(l=>!q||[l.lot,l.code,l.ref].some(v=>String(v||'').toLowerCase().includes(q)));
  body.replaceChildren(table([['Waktu',l=>dt(l.at)],['ID roll',l=>l.lot||'-'],['SKU',l=>l.code],['Jenis',l=>l.type],['Jumlah',l=>l.qty?(l.qty>0?'+':'')+qtyText(l.qty,skuOf(l.code).unit):'-'],['Order / dok / bin',l=>l.ref],['Keterangan',l=>l.note||'-'],['Oleh',l=>l.by||'-']],rows,'Belum ada mutasi.'));};
 find.addEventListener('input',()=>{ledgerFind=find.value;draw();});draw();
 return[card(h('h2',{},'Kartu stok'),h('p',{class:'small muted'},'200 mutasi terbaru.'),find,body)];}
function stockMaster(){const code=h('input',{placeholder:'mis. KIM001',autocapitalize:'characters'}),name=h('input',{placeholder:'mis. Kain Milano'}),machine=sel('Dipakai di',Object.entries(MACHINES).map(([m,d])=>[m,d.n])),unit=sel('Satuan',[['meter','meter'],['cm','cm'],['ml','ml'],['gram','gram'],['pcs','pcs']]),kind=sel('Jenis',Object.entries(SKU_KIND)),min=numInput('Minimum'),pack=numInput('Isi per kemasan');
 const bin=h('input',{placeholder:'mis. A1.2','aria-label':'Kode bin',autocapitalize:'characters'}),binNote=h('input',{placeholder:'Keterangan rak','aria-label':'Keterangan bin'});
 return[card(h('h2',{},'Tambah SKU'),h('div',{class:'f'},lab('Kode SKU',code),lab('Nama (sama dengan item Moka untuk barang jadi / jasa)',name),lab('Jenis',kind),lab('Dipakai di',machine),lab('Satuan',unit),lab('Stok minimum',min),lab('Isi per kemasan (mis. 1 botol = 1000 ml)',pack)),h('button',{class:'pri mt',onclick:ev=>{if(!code.value.trim()||!name.value.trim())return toast('Isi kode dan nama SKU.');act(ev,()=>api('POST','/api/stock/sku',{code:code.value,name:name.value,kind:kind.value,machine:machine.value,unit:unit.value,min:Number(min.value)||0,...(S.api>=22&&Number(pack.value)>0?{pack:Number(pack.value)}:{})}),'SKU ditambahkan.');}},'Tambah SKU')),
  card(h('h2',{},'Daftar bin'),h('div',{class:'row'},bin,binNote,h('button',{class:'pri',onclick:ev=>{if(!bin.value.trim())return toast('Isi kode bin.');act(ev,()=>api('POST','/api/stock/bin',{code:bin.value,note:binNote.value||undefined}),'Bin ditambahkan.');}},'Tambah bin')),table([['Bin',b=>h('b',{},b.code)],['Keterangan',b=>b.note||'-'],['Isi',b=>S.lots.filter(l=>l.bin===b.code&&l.status!=='habis').map(l=>l.lot).join(', ')||'Kosong'],['Aksi',b=>h('button',{class:'d',onclick:ev=>act(ev,()=>api('POST','/api/stock/bin',{code:b.code,remove:true}),'Bin dihapus.')},'Hapus')]],S.bins,'Belum ada bin.')),
  card(h('h2',{},'Kategori, stok minimum, isi per kemasan, dan titik pengajuan per SKU'),h('p',{class:'small muted'},'Kategori = layanan (DTF / Sublim) + jenis (Raw Material, Finish Good, Jasa). Samakan dengan kategori di Moka.'),
   h('p',{class:'small muted'},'Ajukan saat sisa = titik pengajuan. Tinta / powder: jumlah botol / pack yang belum habis (di rak, menunggu put away, dan terpasang di mesin), contoh tinta putih DTF 5, tinta lain 2, powder 1. SKU bersatuan meter (PET film, kertas sublim, kertas pelindung, kain): sisa meter di rak dan mesin, contoh PET film 500 = ajukan saat sisa 500 m (5 roll). Kosong atau 0 = tidak dipakai.'),
   S.api>=23?h('p',{class:'small muted'},'Pakai per m PET film = baseline tinta / powder DTF yang dipotong otomatis dari botol / pack terpasang setiap PET film terpotong (cetak, test, reject, margin cetak; margin akhir roll tidak). Sama untuk tinta sublim (per m kertas sublim terpotong) dan kertas pelindung press (per m press).' + ' Kosong = tidak dipotong otomatis. Rekomendasi awal ada di placeholder; kalibrasi dengan angka "aktual" di Production Board setelah botol habis.'):null,
   table([['SKU',k=>k.code+' · '+k.name],['Kategori',k=>catOf(k)],['Satuan',k=>k.unit],['Jenis, minimum, isi per kemasan, pengajuan',k=>{const v=numInput('Minimum '+k.code,{value:k.min,style:'width:110px',title:'Stok minimum'}),kd=sel('Jenis '+k.code,Object.entries(SKU_KIND),{value:k.kind||'rm',style:'width:auto'}),pk=S.api>=22&&k.kind!=='svc'?numInput('Isi per kemasan '+k.code,{value:k.pack||'',style:'width:110px',placeholder:'Isi/kemasan',title:'Isi standar per kemasan untuk GR'}):null,
    ro=S.api>=23&&k.kind!=='svc'?h('input',{type:'number',min:0,step:1,inputmode:'numeric','aria-label':'Titik pengajuan '+k.code,title:'Titik pengajuan ('+(byMeter(k)?'meter':'botol / pack')+')',placeholder:byMeter(k)?'meter':'botol / pack',value:k.reorder??'',style:'width:110px'}):null,
    pm=S.api>=23&&inkFollows(k)?numInput('Pakai per m '+MEDIA_OF[k.machine]+' '+k.code,{value:k.perM??'',style:'width:110px',placeholder:'mis. '+(PER_M_HINT[k.code]??'-'),title:k.unit+' per meter '+MEDIA_OF[k.machine]}):null;
    return h('div',{class:'row'},kd,v,pk,ro?lab('Ajukan saat sisa',ro):null,pm?lab(k.unit+' per m '+MEDIA_OF[k.machine],pm):null,h('button',{onclick:ev=>{if(ro&&ro.value!==''&&!(Number.isInteger(Number(ro.value))&&Number(ro.value)>=0))return toast('Titik pengajuan diisi bilangan bulat (botol / pack, atau meter untuk roll).');
     act(ev,()=>api('PUT','/api/stock/sku/'+k.code,{min:Number(v.value)||0,kind:kd.value,...(pk?{pack:Number(pk.value)||null}:{}),...(ro?{reorder:ro.value===''?0:Number(ro.value)}:{}),...(pm?{per_m:pm.value===''?null:Number(pm.value)}:{})}),k.code+' disimpan.');}},'Simpan'));}]],S.skus))];}
V.stok=()=>{const head=h('div',{},h('h1',{},'SKU dan inventory'),h('p',{class:'muted'},'Alur: GR, put away ke bin, lalu pemakaian per roll. Stok tersedia adalah jumlah sisa semua roll yang sudah di rak.'));
 if(!(S.api>=5))return[head,card(h('p',{},'Inventory per roll aktif setelah Code.gs diperbarui.'))];
 const tabs=[['ringkas','Stok',true,stockSummary],['gr','GR',is('gudang','op','cs','spv','manager'),stockGR],['putaway','Put away',is('gudang','op','cs','spv','manager'),stockPutaway],['pakai','Pemakaian',is('gudang','op','spv'),stockUse],['adjust','Adjustment',S.features?.includes('adjustment')&&is('gudang','spv','manager','fat'),adjustView],['kartu','Kartu stok',true,stockLedger],['film','PET film per batch',S.api>=17,filmReportView],['master','Master SKU & Bin',is('gudang','spv'),stockMaster]].filter(t=>t[2]);
 const current=tabs.find(t=>t[0]===stockTab)||tabs[0],waiting=S.lots.filter(l=>l.status==='menunggu').length;
 return[head,h('div',{class:'tabs wrap'},tabs.map(([k,t])=>h('button',{'aria-pressed':String(k===current[0]),onclick:()=>{stockTab=k;grDone=null;render();}},k==='putaway'&&waiting?t+' ('+waiting+')':t))),current[3]()];};

// ---------- Adjustment stok: mengaktualkan stok setelah stock opname / cycle count ----------
// SKU, jumlah (+ / -), alasan. Tercatat di Kartu stok sebagai "Adjustment" (No ADJ-YYMMDD-NN) dan otomatis masuk Report.
const ADJ_REASONS=['Hasil cycle count','Hasil stock opname','Barang rusak','Barang hilang','Barang ditemukan','Salah input','Lainnya'];
const canAdjust=()=>is('gudang','spv','manager','fat');
let adjSku='',adjDir='-',adjLot='';
function adjustView(){if(!S.features?.includes('adjustment'))return[card(h('p',{},'Adjustment stok aktif setelah Code.gs diperbarui (versi 31).'))];
 const skus=(S.skus||[]).filter(isRm);if(adjSku&&!skus.some(k=>k.code===adjSku))adjSku='';
 const k=adjSku?skuOf(adjSku):null,lots=k?(S.lots||[]).filter(l=>l.sku===k.code&&l.status!=='habis'):[];
 if(adjLot&&!lots.some(l=>l.lot===adjLot))adjLot='';
 const requestKey=uid(),unit=k?k.unit:'';
 const pickSku=sel('SKU',[['','Pilih SKU'],...skus.map(x=>[x.code,x.code+' · '+x.name+' · stok '+qtyText(x.stock,x.unit)])],{value:adjSku,onchange:e=>{adjSku=e.target.value;adjLot='';render();}});
 const dir=sel('Arah adjustment',[['-','Kurangi (fisik lebih sedikit dari sistem)'],['+','Tambah (fisik lebih banyak dari sistem)']],{value:adjDir,onchange:e=>{adjDir=e.target.value;render();}});
 const lot=sel('Roll / kemasan',[['',adjDir==='-'?'Otomatis: dari yang tertua (yang terpasang di mesin terakhir)':'Kemasan baru di bin'],...lots.map(l=>[l.lot,l.lot+' · '+(l.status==='menunggu'?'menunggu put away':'bin '+(l.bin||'-'))+' · sisa '+qtyText(l.left,unit)])],{value:adjLot,onchange:e=>{adjLot=e.target.value;render();}});
 const qty=numInput('Jumlah adjustment'),bin=binSelect('Bin untuk kemasan baru'),reason=sel('Alasan adjustment',ADJ_REASONS.map(x=>[x,x])),note=h('input',{placeholder:'mis. CC-261212-01: fisik 2 botol, sistem 3',maxlength:300,'aria-label':'Keterangan adjustment'});
 const info=h('p',{class:'small'}),calc=()=>{const q=Number(qty.value)||0;if(!k||!q){info.textContent='';return;}const next=Math.round((k.stock+(adjDir==='-'?-q:q))*1000)/1000;info.textContent='Stok '+k.name+': '+qtyText(k.stock,unit)+' menjadi '+qtyText(next,unit)+'.';info.style.color=next<0?'var(--bad)':'';};
 qty.addEventListener('input',calc);
 const send=ev=>{const q=Number(qty.value);if(!k)return toast('Pilih SKU.');if(!(q>0))return toast('Isi jumlah lebih dari 0.');if(!note.value.trim())return toast('Isi keterangan, mis. nomor cycle count dan hasil hitung.');
  if(adjDir==='+'&&!adjLot&&!bin.value)return toast('Pilih bin untuk kemasan baru.');
  const signed=adjDir==='-'?-q:q;if(!confirm('Adjustment '+k.name+' '+(signed>0?'+':'')+qtyText(signed,unit)+' ('+reason.value+')?'))return;
  act(ev,()=>api('POST','/api/stock/adjustment',{request_key:requestKey,sku:k.code,qty:signed,reason:reason.value,note:note.value.trim(),...(adjLot?{lot:adjLot}:{}),...(adjDir==='+'&&!adjLot?{bin:bin.value}:{})}),r=>'Adjustment '+r.no+' tersimpan. Stok sudah diaktualkan.');};
 const list=S.adjustments||[];
 return[canAdjust()?card(h('h2',{},'Adjustment stok'),h('p',{class:'small muted'},'Untuk mengaktualkan stok setelah stock opname atau cycle count bila ada selisih. Pilih SKU, jumlah yang ditambah atau dikurangi, dan alasannya. Tercatat di Kartu stok sebagai "Adjustment" dan otomatis masuk Report. Selisih dari sesi Cycle Count yang diposting sudah otomatis; adjustment dipakai untuk selisih di luar sesi itu.'),
  h('div',{class:'f'},lab('SKU',pickSku),lab('Arah',dir),lab('Jumlah'+(unit?' ('+(unit==='meter'?'m':unit)+')':''),qty),lab('Roll / kemasan',lot),adjDir==='+'&&!adjLot?lab('Bin kemasan baru',bin):null,lab('Alasan',reason),lab('Keterangan',note)),info,
  h('button',{class:'pri mt',onclick:send},'Simpan adjustment')):card(h('p',{class:'muted'},'Adjustment stok dilakukan oleh Gudang, SPV, Manager, atau FAT.')),
  card(h('h2',{},'Riwayat adjustment'),table([['Waktu',x=>dt(x.at)],['No',x=>h('b',{},x.no)],['SKU',x=>x.code+' · '+skuOf(x.code).name],['Roll',x=>x.lot||'-'],['Jumlah',x=>h('span',{style:x.qty<0?'color:var(--bad)':''},(x.qty>0?'+':'')+qtyText(x.qty,skuOf(x.code).unit))],['Alasan',x=>x.note||'-'],['Oleh',x=>x.by||'-']],list,'Belum ada adjustment.'))];}
// ---------- Cycle Count bahan baku (pengganti stock opname) ----------
// Petugas menimbang roll / kemasan tanpa melihat stok sistem; FAT, SPV, atau Manager memposting selisihnya ke kartu stok.
let ccTab='hitung',ccOpen='',ccFind='';
const CC_TOL=2;
const ccBase=sku=>(S.cycle?.baselines||[]).find(b=>b.sku===sku);
const ccWeighed=b=>b&&b.method==='timbang'&&b.refQty>0&&b.refG>0;
const ccQty=(b,g)=>{const net=g-(b.tare||0);return net< -1e-9?null:Math.max(0,Math.round(net/b.refG*b.refQty*1000)/1000);};
const ccNeedNote=(sys,cnt)=>{const d=Math.abs(cnt-sys);return d>1e-9&&(sys<=0||d/sys*100>CC_TOL+1e-9);};
const ccUnit=sku=>{const u=skuOf(sku).unit;return u==='meter'?'m':u;};
const ccLot=code=>(S.lots||[]).find(l=>l.lot===code)||{};
const ccDay=t=>t?new Date(t).toLocaleDateString('id-ID',{timeZone:'Asia/Makassar',day:'numeric',month:'short',year:'numeric'}):'-';
const ccSigned=(n,sku)=>n==null?'-':(n>0?'+':'')+qtyText(n,skuOf(sku).unit);
/** Hitungan terakhir per roll dari sesi yang sudah diposting. */
function ccLast(){const m={};for(const s of(S.cycle?.counts||[]).filter(x=>x.status==='diposting').slice().reverse())for(const l of s.lines)m[l.lot]={at:s.closedAt||l.at,no:s.no,variance:l.variance,counted:l.counted};return m;}
function ccStart(){const skus=sel('SKU',[['','Semua SKU'],...S.skus.filter(isRm).map(k=>[k.code,k.code+' · '+k.name])],{style:'width:auto'}),bin=sel('Bin',[['','Semua bin'],...(S.bins||[]).map(b=>[b.code,b.code+(b.note?' · '+b.note:'')])],{style:'width:auto'}),note=h('input',{placeholder:'mis. Cycle count mingguan PET film','aria-label':'Catatan sesi'});
 return card(h('h2',{},'Mulai sesi hitung'),h('p',{class:'small muted'},'Semua roll / kemasan yang ada di rak untuk SKU dan bin terpilih masuk daftar hitung. Disarankan bergilir: PET film dan tinta tiap minggu, bahan lain tiap bulan.'),
  h('div',{class:'row'},skus,bin,note,h('button',{class:'pri',onclick:ev=>act(ev,async()=>{const r=await api('POST','/api/cycle/start',{skus:skus.value?[skus.value]:[],bin:bin.value||undefined,note:note.value||undefined});ccOpen=r.no;return r;},r=>'Sesi '+r.no+' dibuat, '+r.lots+' roll / kemasan.')},'Mulai')));}
function ccLineRow(s,l,approver){const k=skuOf(l.sku),b=ccBase(l.sku),weigh=ccWeighed(b),lot=ccLot(l.lot),open=s.status==='hitung';
 if(!open)return null;
 const input=numInput(weigh?'Berat kotor '+l.lot:'Jumlah '+l.lot,{style:'width:120px'}),note=h('input',{placeholder:'Keterangan','aria-label':'Keterangan '+l.lot,value:l.note||'',style:'min-width:140px'}),out=h('span',{class:'small'});
 const calc=()=>{const v=Number(input.value);if(input.value===''){out.textContent='';return;}const q=weigh?ccQty(b,v):v;out.textContent=q==null?'Di bawah berat wadah':'= '+qtyText(q,k.unit)+(approver&&l.system!=null?' · selisih '+ccSigned(Math.round((q-(lot.left??l.system))*1000)/1000,l.sku):'');};
 input.addEventListener('input',calc);
 const save=ev=>{if(input.value==='')return toast(weigh?'Isi berat timbang (gram).':'Isi jumlah hitung.');const v=Number(input.value);
  act(ev,()=>api('POST','/api/cycle/count',{cc_no:s.no,lot:l.lot,...(weigh?{gross_g:v}:{qty:v}),note:note.value||undefined}),r=>l.lot+': '+qtyText(r.counted,k.unit)+(r.variance!=null&&r.variance?' (selisih '+ccSigned(r.variance,l.sku)+')':'')+'.');};
 return h('div',{class:'row'},input,h('span',{class:'small muted'},weigh?'gram':ccUnit(l.sku)),note,h('button',{class:l.at?'':'pri',onclick:save},l.at?'Hitung ulang':'Simpan'),out);}
function ccSession(s){const approver=!!S.cycle?.approver,done=s.lines.filter(l=>l.at).length,open=s.status==='hitung';
 const cols=[['Roll',l=>h('span',{},h('b',{},l.lot),h('br'),h('span',{class:'small muted'},'batch '+(ccLot(l.lot).batch||'-')))],['SKU',l=>h('span',{},l.sku,h('br'),h('span',{class:'small muted'},skuOf(l.sku).name))],['Bin',l=>l.bin||'-'],
  ['Hasil hitung',l=>l.at?h('span',{},h('b',{},qtyText(l.counted,skuOf(l.sku).unit)),l.gross!=null?h('span',{class:'small muted'},' dari '+num3(l.gross)+' g'):null,h('br'),h('span',{class:'small muted'},l.by+' · '+dt(l.at))):h('span',{class:'tag warn'},'Belum dihitung')],
  ...(approver||!open?[['Sistem',l=>l.system==null?'-':qtyText(l.system,skuOf(l.sku).unit)],['Selisih',l=>l.variance==null?'-':h('span',{class:'tag '+(!l.variance?'ok':ccNeedNote(l.system,l.counted)?'bad':'warn')},ccSigned(l.variance,l.sku))]]:[]),
  ['Keterangan',l=>l.note||'-'],...(open?[['Input',l=>ccLineRow(s,l,approver)]]:[])];
 const total={};for(const l of s.lines.filter(x=>x.variance))total[l.sku]=Math.round(((total[l.sku]||0)+l.variance)*1000)/1000;
 return card(h('div',{class:'row'},h('h2',{style:'margin:0;flex:1'},s.no+' · '+s.scope),h('span',{class:'tag '+(open?'warn':s.status==='batal'?'':'ok')},open?'Sedang dihitung':s.status==='batal'?'Dibatalkan':'Diposting')),
  h('p',{class:'small muted'},'Dibuat '+s.by+' · '+dt(s.at)+(s.note?' · '+s.note:'')+(s.closedAt?' · '+(s.status==='batal'?'dibatalkan ':'diposting ')+s.closedBy+' '+dt(s.closedAt):'')+' · '+done+' dari '+s.lines.length+' sudah dihitung.'),
  open&&!approver?h('p',{class:'small'},'Hitung tanpa melihat stok sistem. Timbang roll / kemasan apa adanya (dengan selongsong / wadah); sistem menghitung sisanya dari baseline.'):null,
  Object.keys(total).length?h('p',{},h('b',{},'Total selisih: '),Object.entries(total).map(([k,v])=>k+' '+ccSigned(v,k)).join(' · ')):null,
  table(cols,s.lines,'Tidak ada roll.'),
  open?h('div',{class:'row mt'},approver?h('button',{class:'pri',onclick:ev=>{if(done<s.lines.length)return toast('Masih '+(s.lines.length-done)+' roll belum dihitung.');if(confirm('Posting '+s.no+'? Selisih masuk kartu stok dan tidak dapat dibatalkan.'))act(ev,()=>api('POST','/api/cycle/post',{cc_no:s.no}),r=>s.no+' diposting, '+r.adjusted+' roll disesuaikan.');}},'Posting ke stok'):h('span',{class:'small muted'},'Setelah semua dihitung, FAT / SPV / Manager memposting sesi ini.'),
   h('button',{class:'d',onclick:ev=>{if(confirm('Batalkan sesi '+s.no+'?'))act(ev,()=>api('POST','/api/cycle/cancel',{cc_no:s.no}),'Sesi dibatalkan.');}},'Batalkan sesi')):null);}
/** Pola dan tolok ukur Cycle Count, tampil di tab Hitung. */
function ccGuide(open){const li=(...t)=>h('li',{},...t),b=t=>h('b',{},t);
 return h('details',{class:'card',...(open?{open:true}:{})},h('summary',{},h('b',{},'Pola dan tolok ukur Cycle Count')),
  h('h3',{class:'mt'},'Pola (jadwal dan urutan)'),
  h('ol',{},
   li(b('Jadwal bergilir. '),'Mingguan, Senin pagi sebelum produksi: PET film, tinta DTF, dan powder (cepat habis dan mahal). Bulanan, minggu pertama: kertas sublim, tinta sublim, kertas pelindung press, kain, cairan cleaning. Hitung tambahan bila ada selisih besar atau sebelum tutup buku.'),
   li(b('Mulai sesi '),'per SKU atau per bin. Semua roll / botol / pack yang belum habis masuk daftar, termasuk yang sedang terpasang di mesin.'),
   li(b('Hitung buta. '),'Gudang / Operator menimbang atau menghitung tanpa melihat stok sistem, lalu mengisi berat (gram) atau jumlah per roll / botol.'),
   li(b('Tinjau dan posting. '),'FAT / SPV / Manager melihat selisih per roll, memeriksa keterangan, lalu memposting. Selisih masuk kartu stok sebagai Cycle Count dan stok sistem mengikuti hasil hitung.')),
  h('h3',{class:'mt'},'Tolok ukur hitung'),
  h('ul',{},
   li(b('Rumus timbang: '),'sisa = (berat timbang − berat wadah) ÷ berat isi acuan × isi acuan. Wadah dan acuan diatur per SKU di tab Baseline.'),
   li(b('PET film / kertas sublim: '),'wadah = selongsong roll. Contoh PET film: selongsong 1 kg, 1 kg per 10 m. Roll ditimbang 8 kg = (8.000 − 1.000) ÷ 1.000 × 10 = 70 m.'),
   li(b('Tinta: '),'wadah = botol kosong, acuan dari botol baru penuh (mis. 1.000 ml = 1.100 g). Tiap warna punya baseline sendiri karena berat jenisnya berbeda.'),
   li(b('Powder: '),'wadah = kantong / toples kosong, acuan 1.000 g = 1.000 g.'),
   li(b('Kemasan tersegel: '),'boleh metode Hitung / ukur langsung, isi penuh sesuai label.'),
   li(b('Selisih = hasil hitung − stok sistem. '),'Toleransi '+CC_TOL+'%: sampai '+CC_TOL+'% boleh langsung diposting; di atas '+CC_TOL+'% petugas wajib mengisi keterangan dan peninjau memeriksa dulu (salah catat pemakaian, reject belum dicatat, atau baseline perlu kalibrasi ulang).'),
   li(b('Akurasi stok (KPI): '),'jumlah roll / kemasan dengan selisih ≤ '+CC_TOL+'% ÷ semua yang dihitung dalam periode. Target disarankan ≥ 95%.')),
  h('p',{class:'small muted'},'Timbangan digital resolusi 1 g untuk tinta dan powder; untuk roll cukup resolusi 10 g.'));}
function ccCount(){const open=(S.cycle?.counts||[]).filter(s=>s.status==='hitung');
 if(open.length&&!open.some(s=>s.no===ccOpen))ccOpen=open[0].no;
 const s=open.find(x=>x.no===ccOpen);
 return[ccGuide(!open.length),ccStart(),open.length>1?h('div',{class:'tabs wrap'},open.map(x=>h('button',{'aria-pressed':String(x.no===ccOpen),onclick:()=>{ccOpen=x.no;render();}},x.no+' ('+x.lines.filter(l=>l.at).length+'/'+x.lines.length+')'))):null,
  s?ccSession(s):card(h('p',{class:'muted'},'Belum ada sesi yang sedang dihitung.'))];}
/** Laporan inventory per roll: batch, bin, tanggal datang, sisa, hitungan terakhir. */
function ccReport(){const last=ccLast(),lots=(S.lots||[]).filter(l=>l.status!=='habis'),body=h('div'),find=h('input',{value:ccFind,placeholder:'Cari SKU, batch, ID roll, atau bin','aria-label':'Cari inventory',style:'max-width:320px'});
 const per=S.skus.filter(isRm).map(k=>{const of=lots.filter(l=>l.sku===k.code);return{k,rolls:of.length,qty:Math.round(of.reduce((a,l)=>a+l.left,0)*1000)/1000,bins:[...new Set(of.map(l=>l.bin).filter(Boolean))].join(', '),oldest:of.length?Math.min(...of.map(l=>l.at)):null};}).filter(x=>x.rolls);
 const draw=()=>{const q=ccFind.trim().toLowerCase(),rows=lots.filter(l=>!q||[l.sku,l.batch,l.lot,l.bin,skuOf(l.sku).name].some(v=>String(v||'').toLowerCase().includes(q)));
  body.replaceChildren(table([['SKU',l=>h('span',{},h('b',{},l.sku),h('br'),h('span',{class:'small muted'},skuOf(l.sku).name))],['No GR',l=>l.batch],['ID roll',l=>l.lot],['Bin',l=>l.bin||h('span',{class:'tag warn'},'Belum put away')],['Tgl datang',l=>ccDay(l.at)],['Supplier',l=>l.supplier+(l.doc?' · '+l.doc:'')],['Sisa',l=>h('b',{},qtyText(l.left,skuOf(l.sku).unit))],['Hitung terakhir',l=>last[l.lot]?h('span',{},ccDay(last[l.lot].at),h('br'),h('span',{class:'small muted'},last[l.lot].no+(last[l.lot].variance?' · '+ccSigned(last[l.lot].variance,l.sku):' · sesuai'))):'-']],rows,'Belum ada stok.'));};
 find.addEventListener('input',()=>{ccFind=find.value;draw();});draw();
 return[card(h('div',{class:'row'},h('h2',{style:'margin:0;flex:1'},'Ringkasan per SKU'),h('button',{class:'pri',onclick:()=>ccDownload(lots,per,last)},'Unduh Excel (CSV)')),
   table([['SKU',x=>h('span',{},h('b',{},x.k.code),h('br'),h('span',{class:'small muted'},x.k.name))],['Stok',x=>h('b',{},qtyText(x.qty,x.k.unit))],['Roll / kemasan',x=>x.rolls],['Bin',x=>x.bins||'-'],['GR terlama',x=>ccDay(x.oldest)]],per,'Belum ada stok.')),
  card(h('h2',{},'Inventory per batch dan roll'),h('p',{class:'small muted'},'Setiap bahan baku tercatat dengan nomor batch, ID roll, bin, dan tanggal datang (GR).'),find,body)];}
function ccDownload(lots,per,last){const u=c=>ccUnit(c);
 downloadSheets('Tigalapan-Grafika-inventory-'+S.today+'.csv',['Tigalapan Grafika Print Hub - Laporan Inventory (Cycle Count)','Diunduh '+new Date().toLocaleString('id-ID')],[
  ['Ringkasan per SKU',['SKU','Nama','Satuan','Stok','Roll / kemasan','Bin','GR terlama'],per.map(x=>[x.k.code,x.k.name,u(x.k.code),x.qty,x.rolls,x.bins,ccDay(x.oldest)])],
  ['Inventory per roll',['SKU','Nama','Batch','ID roll','Bin','Tgl datang','Supplier','Keterangan','Awal','Sisa','Satuan','Status','Hitung terakhir','Sesi','Selisih terakhir'],lots.map(l=>{const k=skuOf(l.sku),c=last[l.lot];return[l.sku,k.name,l.batch,l.lot,l.bin||'',ccDay(l.at),l.supplier,l.doc||'',l.initial,l.left,u(l.sku),l.status,c?ccDay(c.at):'',c?c.no:'',c?c.variance||0:''];})]]);}
function ccBaselines(){const approver=!!S.cycle?.approver;
 const row=k=>{const b=ccBase(k.code)||{method:'hitung'},unit=ccUnit(k.code);
  const method=sel('Metode '+k.code,[['timbang','Timbang'],['hitung','Hitung / ukur langsung']],{value:b.method,style:'width:auto'}),tare=numInput('Berat wadah '+k.code,{value:b.tare??'',style:'width:100px'}),refQty=numInput('Isi acuan '+k.code,{value:b.refQty??'',style:'width:90px'}),refG=numInput('Berat isi acuan '+k.code,{value:b.refG??'',style:'width:100px'}),full=numInput('Berat kemasan penuh '+k.code,{style:'width:110px',placeholder:'opsional'}),fullQty=numInput('Isi kemasan penuh '+k.code,{style:'width:90px',placeholder:'isi'});
  const ex=h('span',{class:'small muted'});const show=()=>{const bb={method:method.value,tare:Number(tare.value)||0,refQty:Number(refQty.value),refG:Number(refG.value)};ex.textContent=method.value==='timbang'&&bb.refQty>0&&bb.refG>0?'Contoh: timbang '+num3(bb.tare+bb.refG*5)+' g = '+qtyText(ccQty(bb,bb.tare+bb.refG*5),k.unit):'';};
  [method,tare,refQty,refG].forEach(e=>e.addEventListener('input',show));show();
  const calib=()=>{if(!(Number(full.value)>0)||!(Number(fullQty.value)>0))return toast('Isi berat kemasan penuh dan isinya.');refQty.value=Number(fullQty.value);refG.value=Math.round((Number(full.value)-(Number(tare.value)||0))*1000)/1000;method.value='timbang';show();};
  return h('div',{},h('div',{class:'row'},method,lab('Wadah / selongsong (g)',tare),lab('Isi acuan ('+unit+')',refQty),lab('Berat isi acuan (g)',refG),h('button',{class:'pri',onclick:ev=>act(ev,()=>api('POST','/api/cycle/baseline',{sku:k.code,method:method.value,tare_g:tare.value===''?null:Number(tare.value),ref_qty:refQty.value===''?null:Number(refQty.value),ref_g:refG.value===''?null:Number(refG.value)}),'Baseline '+k.code+' disimpan.')},'Simpan')),
   h('div',{class:'row small'},'Kalibrasi dari kemasan baru: berat penuh',full,'g, isi',fullQty,unit,h('button',{onclick:calib},'Hitung baseline')),ex);};
 const view=k=>{const b=ccBase(k.code);return!b?'Belum diatur':b.method==='hitung'?'Hitung / ukur langsung':'Wadah '+num3(b.tare||0)+' g, '+num3(b.refG)+' g per '+qtyText(b.refQty,k.unit);};
 return[card(h('h2',{},'Rekomendasi cara hitung sisa'),
   h('p',{},h('b',{},'PET film: '),'timbang roll beserta selongsongnya. Sisa = (berat - berat selongsong) / berat per 10 m x 10. Contoh baseline 1 kg selongsong dan 1 kg per 10 m: roll 8 kg = 70 m. Kalibrasi ulang tiap ganti supplier atau ketebalan film dengan menimbang roll baru 100 m.'),
   h('p',{},h('b',{},'Powder: '),'timbang kantong / toples dengan timbangan digital resolusi 1 g. Sisa (gram) = berat - berat kantong kosong. Isi acuan 1.000 g = 1.000 g. Powder yang sudah dituang ke shaker dianggap terpakai.'),
   h('p',{},h('b',{},'Tinta: '),'timbang botol (resolusi 1 g), lalu ubah ke ml dengan berat jenis. Kalibrasi sekali per jenis tinta: timbang botol baru penuh (mis. 1.000 ml) dan botol kosongnya, lalu isi kolom kalibrasi di bawah. Tinta putih lebih berat dari CMYK, jadi tiap warna punya baseline sendiri. Botol yang terpasang di mesin ditandai habis di Production Board saat kosong.'),
   h('p',{class:'small muted'},'Toleransi selisih '+CC_TOL+'%: di atasnya petugas wajib mengisi keterangan, dan FAT / SPV / Manager meninjau sebelum posting.')),
  card(h('h2',{},'Baseline per SKU'),approver?table([['SKU',k=>h('span',{},h('b',{},k.code),h('br'),h('span',{class:'small muted'},k.name))],['Baseline',row]],S.skus):table([['SKU',k=>k.code+' · '+k.name],['Baseline',view]],S.skus))];}
function ccHistory(){const list=(S.cycle?.counts||[]).filter(s=>s.status!=='hitung');
 return list.length?list.map(ccSession):[card(h('p',{class:'muted'},'Belum ada sesi yang selesai.'))];}
V.cycle=()=>{const head=h('div',{},h('h1',{},'Cycle Count bahan baku'),h('p',{class:'muted'},'Hitung stok bergilir per SKU atau bin. PET film, powder, dan tinta ditimbang lalu dikonversi lewat baseline. Selisih diposting ke kartu stok oleh FAT / SPV / Manager.'));
 if(!(S.api>=16)||!S.cycle)return[head,card(h('p',{},'Cycle Count aktif setelah Code.gs diperbarui dan setup() dijalankan.'))];
 const open=S.cycle.counts.filter(s=>s.status==='hitung').length;
 const tabs=[['hitung',open?'Hitung ('+open+')':'Hitung',ccCount],['laporan','Laporan inventory',ccReport],['baseline','Baseline',ccBaselines],['riwayat','Riwayat',ccHistory],...(S.features?.includes('adjustment')?[['adjust','Adjustment',adjustView]]:[])];
 const current=tabs.find(t=>t[0]===ccTab)||tabs[0];
 return[head,h('div',{class:'tabs wrap'},tabs.map(([k,t])=>h('button',{'aria-pressed':String(k===current[0]),onclick:()=>{ccTab=k;render();}},t))),current[2]()];};

// ---------- Tinta (C/M/Y/K/W) dan powder DTF: botol / pack bernomor, terpasang di mesin, titik pengajuan ----------
// Alur sama dengan PET film: GR (nomor botol / pack) → put away → pasang di mesin. Status dihitung dari jumlah kemasan yang belum habis.
const REORDER_TAG={aman:['Aman','ok'],ajukan:['Perlu pengajuan','bad'],kosong:['Habis, segera ajukan','bad']};
// SKU bersatuan meter (PET film, kertas sublim, kertas pelindung): titik pengajuan dalam meter, dibanding sisa meter (rak + mesin). Lainnya: jumlah botol / pack.
const byMeter=k=>k&&k.unit==='meter';
const reorderLeft=k=>byMeter(k)?(Array.isArray(k.rack)?Math.round(((k.loaded?k.loaded.left:0)+k.rack.reduce((a,l)=>a+l.left,0))*1000)/1000:Number(k.stock)||0):k.packs;
const reorderOf=k=>{if(!(k&&k.reorder>0))return null;const left=reorderLeft(k);return left<=0?'kosong':left<=k.reorder?'ajukan':'aman';};
const packWord=k=>k.unit==='ml'?'botol':k.unit==='meter'?'roll':'pack';
const reorderUnit=k=>byMeter(k)?'m':packWord(k);
// Baseline rekomendasi (per meter PET film 60 cm, cakupan gang sheet ±65%). Dikalibrasi dari pemakaian aktual per botol.
const PER_M_HINT={'SDP-DTF-INK-WH':12,'SDP-DTF-INK-CY':3,'SDP-DTF-INK-MG':3,'SDP-DTF-INK-YL':3,'SDP-DTF-INK-BK':2.5,'SDP-DTF-PWD-01':35,'SDP-SUB-INK-CY':4,'SDP-SUB-INK-MG':4,'SDP-SUB-INK-YL':4,'SDP-SUB-INK-BK':4,'SDP-SUB-TSU-01':1};
// Ikut terpotong otomatis per meter media: tinta / powder DTF (per m PET film), tinta sublim (per m kertas), kertas pelindung press (per m press).
const MEDIA_OF={dtf:'PET film',subp:'kertas sublim',cal:'press'};
const inkFollows=k=>(!k.kind||k.kind==='rm')&&((k.machine==='dtf'||(k.machine==='subp'&&S.api>=28))&&(k.unit==='ml'||k.unit==='gram')||(k.machine==='cal'&&S.api>=28&&k.code==='SDP-SUB-TSU-01'));
const reorderTag=k=>{const st=reorderOf(k);return st?h('span',{class:'tag '+REORDER_TAG[st][1]},REORDER_TAG[st][0]):null;};
const reorderNeeds=list=>(list||[]).filter(k=>['ajukan','kosong'].includes(reorderOf(k)));
const reorderLine=k=>k.name+' sisa '+(byMeter(k)?num(reorderLeft(k))+' m':k.packs+' '+packWord(k))+' (ajukan saat '+k.reorder+' '+reorderUnit(k)+')';
function reorderNotice(list,extra){const need=reorderNeeds(list);if(!need.length)return null;const go=openTo(['stok']);
 return h('div',{class:'card notice bad'},h('b',{},'Pengajuan pembelian: '),need.map(reorderLine).join(' · ')+'. ',extra||'Ajukan pembelian, lalu GR dan put away saat barang datang.',go?[' ',h('a',{...go},'Buka SKU & Inventory')]:null);}
const PLACE={dtf:'Mesin DTF',subp:'Printer sublim',cal:'Mesin press'};
function supplyPanel(machines,title){if(!(S.api>=23))return null;const slots=(S.supply?.slots||[]).filter(x=>machines.includes(x.machine||'dtf'));if(!slots.length)return null;const run=is('op','spv'),need=reorderNeeds(slots);
 const actions=x=>{const pick=sel('Kemasan '+x.sku,[['',x.rack.length?'Pilih '+packWord(x)+' dari rak':'Tidak ada di rak'],...x.rack.map(l=>[l.lot,l.lot+' · bin '+(l.bin||'-')+(x.unit==='meter'?' · '+qtyText(l.left,x.unit):'')])],{style:'width:auto'}),w=packWord(x);
  const load=ev=>{if(!pick.value)return toast('Pilih '+w+' dari rak.');if(x.loaded&&!confirm(x.loaded.lot+' kosong dan diganti '+pick.value+'?'))return;act(ev,()=>api('POST','/api/supply/load',{lot:pick.value,...(x.loaded?{prev:'habis'}:{})}),r=>r.lot+' terpasang'+(r.replaced?', '+r.replaced+' tercatat habis.':'.'));};
  return h('div',{class:'row'},pick,h('button',{class:'pri',onclick:load,disabled:!x.rack.length},x.loaded?'Ganti '+w+' (lama habis)':'Pasang di mesin'),
   x.loaded?h('button',{class:'d',onclick:ev=>{if(!confirm(x.loaded.lot+' habis?'))return;act(ev,()=>api('POST','/api/supply/unload',{sku:x.sku,finish:true}),x.loaded.lot+' tercatat habis.');}},'Tandai habis'):null);};
 return card(h('div',{class:'row'},h('h2',{style:'margin:0;flex:1'},title),need.length?h('span',{class:'tag bad'},need.length+' perlu pengajuan'):h('span',{class:'tag ok'},'Stok aman')),
  h('p',{class:'small muted'},'Alur sama dengan PET film: GR (tiap botol / pack / roll bernomor), put away ke bin, lalu pasang di mesin. Saat kosong, pilih kemasan berikutnya dan tekan Ganti: yang lama tercatat habis.'+(machines.includes('subp')?' Pemakaian kertas sublim per order tetap dicatat di form selesai produksi.':'')+(machines.includes('dtf')&&S.api>=23?' Setiap PET film terpotong, botol / pack terpasang ikut berkurang sesuai pakai per m (atur di Master SKU). Saat botol benar-benar habis, angka Aktual dipakai untuk kalibrasi.':'')),
  reorderNotice(slots),
  table([['Bahan',x=>h('span',{},h('b',{},x.name),h('br'),h('span',{class:'small muted'},x.sku+(machines.length>1?' · '+PLACE[x.machine]:'')))],
   ['Terpasang',x=>x.loaded?h('span',{},h('b',{},x.loaded.lot),h('br'),h('span',{class:'small muted'},'batch '+x.loaded.batch+' · sisa '+qtyText(x.loaded.left,x.unit)+' dari '+qtyText(x.loaded.initial,x.unit)+' · dipasang '+dt(x.loaded.at)+' oleh '+x.loaded.by),
     x.perM?h('span',{class:'bar',role:'img','aria-label':'Sisa '+Math.round(x.loaded.left/x.loaded.initial*100)+'%'},h('i',{style:'width:'+Math.max(0,Math.min(100,x.loaded.left/x.loaded.initial*100))+'%'})):null,
     x.perM&&x.loaded.left<=0?h('span',{class:'tag bad'},'Estimasi habis, cek botol'):null):h('span',{class:'tag warn'},'Belum ada')],
   ...(machines.includes('dtf')&&S.api>=23?[['Pakai per m PET film',x=>h('span',{},x.perM?h('b',{},num3(x.perM)+' '+x.unit+'/m'):h('span',{class:'small muted'},'Belum diatur (tidak dipotong otomatis)'),
     x.perM&&x.loaded?h('span',{class:'small muted'},h('br'),'± '+num(Math.floor(x.loaded.left/x.perM))+' m PET film lagi'):null,
     x.last?h('span',{class:'small muted'},h('br'),'Aktual '+x.last.lot+': '+(x.last.perM!=null?num3(x.last.perM)+' '+x.unit+'/m':'-')+' ('+qtyText(x.last.initial,x.unit)+' / '+num3(x.last.meters)+' m)'):null)]]:[]),
   ['Stok',x=>h('span',{},h('b',{},x.packs+' '+packWord(x)),h('br'),h('span',{class:'small muted'},[x.loaded?'1 terpasang':null,x.rack.length+' di rak',x.waiting?x.waiting+' menunggu put away':null].filter(Boolean).join(' · ')))],
   ['Status',x=>reorderTag(x)||h('span',{class:'small muted'},'Titik pengajuan belum diatur')],
   ...(run?[['Aksi',actions]]:[])],slots));}


// ---------- Rincian PET film terpakai per hari (klik kartu "PET film terpakai hari ini") ----------
let filmDayOpen=false,filmDayDate='',filmDay=null,filmDayBusy=false;
function loadFilmDay(){if(filmDayBusy)return;filmDayBusy=true;api('POST','/api/film/day',{day:filmDayDate||S.today}).then(r=>{filmDay=r;}).catch(oops).finally(()=>{filmDayBusy=false;render();});}
const FILM_GROUP_NAME={yield:'Yield (print bagus)',internal:'Internal usage',reject:'Reject',selisih:'Selisih / habis'};
function filmDayView(){if(!(S.api>=23))return card(h('p',{},'Rincian harian aktif setelah Code.gs diperbarui.'));
 const pick=h('input',{type:'date',value:filmDayDate||S.today,'aria-label':'Tanggal rincian',onchange:e=>{filmDayDate=e.target.value;loadFilmDay();}});
 if(!filmDay||filmDay.day!==(filmDayDate||S.today))return h('div',{class:'card mt'},h('div',{class:'row'},h('h3',{style:'margin:0;flex:1'},'Rincian PET film terpakai'),pick),h('p',{class:'muted'},'Memuat...'));
 const E=filmDay.entries,G=filmDay.groups||{},groupOf=t=>Object.keys(G).find(k=>G[k].includes(t))||'selisih',r3=n=>Math.round(n*1000)/1000;
 const byType={};for(const e of E){const t=byType[e.type]||(byType[e.type]={type:e.type,n:0,m:0});t.n++;t.m=r3(t.m+e.m);}
 const types=Object.values(byType).sort((a,b)=>b.m-a.m),total=r3(E.reduce((a,e)=>a+e.m,0)),byGroup={};for(const t of types){const g=groupOf(t.type);byGroup[g]=r3((byGroup[g]||0)+t.m);}
 const cm=m=>num(Math.round(m*1000)/10)+' cm',mm=m=>m<1?cm(m):num3(m)+' m';
 return h('div',{class:'card mt',id:'filmday'},h('div',{class:'row'},h('h3',{style:'margin:0;flex:1'},'Rincian PET film terpakai · '+mm(total)),pick,h('button',{onclick:()=>{filmDayOpen=false;render();}},'Tutup')),
  h('div',{class:'metrics mt'},Object.keys(FILM_GROUP_NAME).map(g=>h('div',{class:'metric'},h('div',{class:'small muted'},FILM_GROUP_NAME[g]),h('div',{class:'kpi l'},mm(byGroup[g]||0)),h('div',{class:'small muted'},total?Math.round((byGroup[g]||0)/total*1000)/10+'%':'-')))),
  h('h3',{class:'mt'},'Per jenis pemakaian'),
  table([['Jenis',t=>h('b',{},t.type)],['Kelompok',t=>FILM_GROUP_NAME[groupOf(t.type)]],['Kali',t=>t.n],['Panjang',t=>mm(t.m)],['Porsi',t=>total?Math.round(t.m/total*1000)/10+'%':'-']],types,'Belum ada pemakaian pada tanggal ini.'),
  h('h3',{class:'mt'},'Per potongan'),
  table([['Jam',e=>new Date(e.at).toLocaleTimeString('id-ID',{timeZone:'Asia/Makassar',hour:'2-digit',minute:'2-digit'})],['Jenis',e=>e.type],['Panjang',e=>mm(e.m)],['Order / customer',e=>e.customer?h('span',{},e.ref,h('br'),h('span',{class:'small muted'},e.customer)):e.ref||'-'],['Keterangan',e=>e.note||'-'],['Roll',e=>e.lot],['Oleh',e=>e.by]],E.slice().reverse(),'Belum ada pemakaian pada tanggal ini.'));}

// ---------- Tab bahan mesin DTF: PET film | White | Cyan | Magenta | Yellow | Black | Powder ----------
let matTab='film';
const INK_TAB={WH:'White ink',CY:'Cyan ink',MG:'Magenta ink',YL:'Yellow ink',BK:'Black ink'};
const tabName=x=>INK_TAB[x.sku.slice(-2)]&&x.unit==='ml'&&/-INK-/.test(x.sku)?INK_TAB[x.sku.slice(-2)]:x.unit==='gram'?x.name.replace(/ Hot Melt$/,''):x.name.replace(/ DTF$/,'');
function dtfMaterials(){const slots=S.api>=23?(S.supply?.slots||[]).filter(x=>x.machine==='dtf'):[];
 if(!slots.length)return[filmPanel(),supplyPanel(['dtf'],'Tinta dan powder di mesin DTF')];
 if(matTab!=='film'&&!slots.some(x=>x.sku===matTab))matTab='film';
 const dot=x=>{const st=reorderOf(x);return st&&st!=='aman'?h('span',{class:'tag bad',style:'margin-left:6px'},'!'):null;};
 const bar=h('div',{class:'tabs wrap mt',role:'tablist'},[['film','PET film',null],...slots.map(x=>[x.sku,tabName(x),x])].map(([k,t,x])=>h('button',{role:'tab','aria-pressed':String(k===matTab),onclick:()=>{matTab=k;render();}},t,x?dot(x):null)));
 return[bar,matTab==='film'?filmPanel():inkPanel(slots.find(x=>x.sku===matTab))];}
// Bahan printer sublim dan press dalam tab, seperti DTF: kertas sublim, tinta C/M/Y/K, kertas pelindung press.
let subTab='';
const SUB_TAB={CY:'Cyan ink',MG:'Magenta ink',YL:'Yellow ink',BK:'Black ink'};
function subMaterials(){const slots=S.api>=28?(S.supply?.slots||[]).filter(x=>x.machine==='subp'||x.machine==='cal'):[];
 if(!slots.length)return supplyPanel(['subp','cal'],'Tinta dan kertas di mesin sublim');
 const order=[...slots.filter(x=>x.main),...slots.filter(x=>!x.main&&x.machine==='subp'),...slots.filter(x=>x.machine==='cal')];
 if(!order.some(x=>x.sku===subTab))subTab=order[0].sku;
 const name=x=>x.unit==='ml'&&SUB_TAB[x.sku.slice(-2)]?SUB_TAB[x.sku.slice(-2)]:x.name;
 const dot=x=>{const st=reorderOf(x);return st&&st!=='aman'?h('span',{class:'tag bad',style:'margin-left:6px'},'!'):null;};
 const bar=h('div',{class:'tabs wrap mt',role:'tablist','aria-label':'Bahan sublim'},order.map(x=>h('button',{role:'tab','aria-pressed':String(x.sku===subTab),onclick:()=>{subTab=x.sku;render();}},name(x),dot(x))));
 return[h('h2',{class:'mt'},'Bahan printer sublim dan press'),bar,inkPanel(order.find(x=>x.sku===subTab))];}
// Baseline otomatis: isi botol / pack sebelumnya dibagi cm hasil cetak di antara dua loading SKU yang sama.
function baseView(x){const B=x.base;if(!B||x.main)return null;const w=packWord(x),u=x.unit,keep=is('gudang','spv');
 const setRate=(v,ev)=>act(ev,()=>api('PUT','/api/stock/sku/'+x.sku,{min:skuOf(x.sku).min||0,per_m:v}),v?'Pemotongan otomatis '+x.name+' berjalan: '+num3(v)+' '+u+' per m.':'Pemotongan otomatis '+x.name+' dihentikan.');
 return h('div',{class:'card mt'},h('h3',{},'Baseline otomatis dari loading'),
  h('p',{class:'small muted'},'Setiap '+w+' baru dipasang, '+w+' sebelumnya dianggap habis untuk hasil cetak di antara dua loading. Contoh: hari ini '+x.name+' dipasang, besok dipasang lagi, maka baseline = isi 1 '+w+' untuk sekian cm hasil cetak (order selesai cetak). Stok belum dipotong per cetak sampai baseline dipakai.'),
  B.perCm!=null?h('p',{},h('b',{},qtyText(B.qty,u)+' untuk '+num(B.cm)+' cm hasil cetak'),' = '+num3(B.perCm)+' '+u+' per cm ('+num3(B.perM)+' '+u+' per meter)'+(B.n>1?', gabungan '+B.n+' loading terakhir.':'.')):h('p',{class:'muted'},'Belum ada baseline. Terisi otomatis saat '+w+' berikutnya dipasang (loading kedua).'),
  B.list.length?table([['Loading',r=>h('span',{},h('b',{},r.lot),h('br'),h('span',{class:'small muted'},'batch '+(r.batch||'-')))],['Dipasang',r=>dt(r.from)],['Diganti',r=>dt(r.to)],['Isi',r=>qtyText(r.qty,u)],['Hasil cetak',r=>num(r.cm)+' cm'],['Pemakaian',r=>r.perCm!=null?num3(r.perCm)+' '+u+'/cm':'Belum ada cetak']],B.list):null,
  keep&&B.perM?h('div',{class:'row mt'},x.perM===B.perM?h('span',{class:'tag ok'},'Pemotongan memakai baseline ini'):h('button',{class:'pri',onclick:ev=>{if(confirm('Mulai potong '+x.name+' otomatis '+num3(B.perM)+' '+u+' per meter cetak?'))setRate(B.perM,ev);}},x.perM?'Perbarui pemotongan ke baseline ini':'Jalankan pemotongan dengan baseline ini'),
   x.perM?h('button',{class:'d',onclick:ev=>{if(confirm('Hentikan pemotongan otomatis '+x.name+'?'))setRate(null,ev);}},'Hentikan pemotongan'):null):null);}
function inkPanel(x){const PLACE={dtf:'Mesin DTF',subp:'Printer Sublim',cal:'Mesin Press'},place=PLACE[x.machine]||'Mesin',media=x.media||'PET film',run=is('op','spv'),L=x.loaded,w=packWord(x),pct=L&&L.initial?Math.max(0,Math.min(100,L.left/L.initial*100)):0;
 const metric=(t,v,sub,c)=>h('div',{class:'metric'},h('div',{class:'small muted'},t),h('div',{class:'kpi l '+(c||'')},v),sub?h('div',{class:'small muted'},sub):null);
 const onRack=x.rack.reduce((a,l)=>a+l.left,0),total=Math.round(((L?L.left:0)+onRack)*1000)/1000,st=reorderOf(x);
 const pick=sel('Pilih '+w,[['',x.rack.length?'Pilih '+w+' dari rak':'Tidak ada di rak'],...x.rack.map(l=>[l.lot,l.lot+' · bin '+(l.bin||'-')+' · '+qtyText(l.left,x.unit)])],{style:'width:auto'});
 const load=ev=>{if(!pick.value)return toast('Pilih '+w+' dari rak.');if(L&&!confirm(L.lot+' kosong dan diganti '+pick.value+'?'))return;act(ev,()=>api('POST','/api/supply/load',{lot:pick.value,...(L?{prev:'habis'}:{})}),r=>r.lot+' terpasang'+(r.replaced?', '+r.replaced+' tercatat habis.':'.'));};
 const rows=[...(L?[{lot:L.lot,batch:L.batch,bin:place,left:L.left,initial:L.initial,state:'terpasang'}]:[]),...x.rack.map(l=>({...l,state:l.left>=l.initial-1e-9?'utuh':'sebagian'}))];
 return card(h('div',{class:'row'},h('h2',{style:'margin:0;flex:1'},x.name+' di '+place.toLowerCase()),L?(x.perM&&L.left<=0?h('span',{class:'tag bad'},'Estimasi habis, cek '+w):h('span',{class:'tag ok'},'Running')):h('span',{class:'tag warn'},'Belum ada '+w+' terpasang')),
  h('p',{class:'small muted'},'Alur: GR (nomor '+w+'), put away ke rak, pasang di mesin. '+(x.main?'Saat Selesai cetak sublim, kertas dipotong otomatis dari roll terpasang sepanjang meter order.':x.perM?'Setiap '+media+' terpotong, '+w+' terpasang berkurang '+num3(x.perM)+' '+x.unit+' per meter.':'Saat ini hanya loading: tercatat '+w+' nomor GR mana yang terpasang, stok berkurang saat '+w+' diganti (yang lama habis). Pemotongan otomatis dijalankan setelah baseline terisi.')+' Saat '+w+' kosong, pasang '+w+' berikutnya dengan Ganti.'),
  L?[h('div',{class:'metrics mt'},metric(w[0].toUpperCase()+w.slice(1)+' terpasang',L.lot,'Batch '+L.batch+' · dipasang '+dt(L.at)+' oleh '+L.by),metric('Sisa',qtyText(L.left,x.unit),'dari '+qtyText(L.initial,x.unit),pct<10?'down':''),x.main?metric('Dipotong per order','Meter order','sesuai Selesai cetak'):metric('Pakai per m '+media,x.perM?num3(x.perM)+' '+x.unit+'/m':'Hanya loading',x.perM?'± '+num(Math.floor(L.left/x.perM))+' m '+media+' lagi':'Belum dipotong per cetak, menunggu baseline','')),
   h('span',{class:'bar mt',role:'img','aria-label':'Sisa '+Math.round(pct)+'%'},h('i',{style:'width:'+pct+'%'}))]:null,
  h('div',{class:'metrics mt'},metric('Stok (rak + mesin)',qtyText(total,x.unit),x.packs+' '+w+(x.waiting?' · '+x.waiting+' menunggu put away':'')+(x.reorder?' · ajukan saat '+x.reorder+' '+reorderUnit(x):''),st&&st!=='aman'?'down':''),
   metric('Terpakai hari ini',qtyText(x.today||0,x.unit),x.main?'Order sublim dan '+w+' habis':'Otomatis dari '+media+' dan '+w+' habis'),
   metric('Aktual '+w+' terakhir',x.last?.perM!=null?num3(x.last.perM)+' '+x.unit+'/m':'-',x.last?x.last.lot+': '+qtyText(x.last.initial,x.unit)+' untuk '+num3(x.last.meters)+' m '+media:'Muncul setelah '+w+' utuh dipakai sampai habis')),
  reorderNotice([x]),
  baseView(x),
  table([[w[0].toUpperCase()+w.slice(1),r=>h('span',{},h('b',{},r.lot),h('br'),h('span',{class:'small muted'},'batch '+r.batch))],['Bin',r=>r.bin||'-'],['Sisa',r=>qtyText(r.left,x.unit)+' dari '+qtyText(r.initial,x.unit)],['Status',r=>h('span',{class:'tag '+ROLL_STATE[r.state][1]},ROLL_STATE[r.state][0])]],rows,'Belum ada '+w+' di rak maupun di mesin. Lakukan GR dan put away.'),
  run?h('div',{class:'row mt'},pick,h('button',{class:'pri',onclick:load,disabled:!x.rack.length},L?'Ganti '+w+' (lama habis)':'Pasang di mesin'),L?h('button',{class:'d',onclick:ev=>{if(!confirm(L.lot+' habis?'))return;act(ev,()=>api('POST','/api/supply/unload',{sku:x.sku,finish:true}),L.lot+' tercatat habis.');}},'Tandai habis'):null):null);}

// ---------- PET film DTF: loading, kegiatan harian, laporan per batch ----------
// Alur: GR (batch + nomor roll) → put away → loading ke mesin → printing. Semua potongan dari roll yang terpasang.
const cmText=m=>num(Math.round(m*1000)/10)+' cm';
let filmCm='';
// Kapasitas mesin (jam) dipisah dari stok PET film (meter roll), plus daftar roll per nomor dan peringatan top up.
const ROLL_STATE={terpasang:['Terpasang di mesin','ok'],utuh:['Utuh','dtf'],sebagian:['Sebagian terpakai','warn'],menunggu:['Menunggu put away','']};
function filmStock(F){const rolls=F.rolls||[];if(!rolls.length&&!F.loaded)return h('div',{class:'card notice bad mt'},h('b',{},'PET film perlu top up. '),'Tidak ada roll PET film di rak maupun di mesin. Lakukan GR.');
 const avail=rolls.filter(r=>r.state!=='menunggu').reduce((a,r)=>a+r.left,0),intact=rolls.filter(r=>r.state==='utuh').length,cap=(S.capacity?.days||[]).find(d=>d.machine==='dtf');
 const metric=(t,v,sub,c)=>h('div',{class:'metric'},h('div',{class:'small muted'},t),h('div',{class:'kpi l '+(c||'')},v),sub?h('div',{class:'small muted'},sub):null);
 const low=intact===0||(F.min>0&&avail<=F.min)||(F.reorder>0&&avail<=F.reorder),warn=!low&&intact===1;
 return[h('div',{class:'metrics mt'},
   metric('Kapasitas mesin DTF (jam kerja)',cap?num(cap.free)+' m sisa':'-',cap?'dari '+num(cap.capacity)+' m pada '+dayText(cap.day)+' · terjadwal '+num(cap.booked)+' m':'Norma DTF belum diatur'),
   metric('Stok PET film (rak + mesin)',num3(avail)+' m',intact+' roll utuh · '+rolls.length+' roll total'+(F.min?' · minimum '+num3(F.min)+' m':''),low?'down':''),
   h('button',{class:'metric link',type:'button','aria-expanded':String(filmDayOpen),title:'Lihat rincian pemakaian',onclick:()=>{filmDayOpen=!filmDayOpen;if(filmDayOpen){filmDayDate=S.today;loadFilmDay();}else render();}},h('div',{class:'small muted'},'PET film terpakai hari ini'),h('div',{class:'kpi l'},num3(F.usedToday||0)+' m'),h('div',{class:'small muted'},(filmDayOpen?'Tutup rincian':'Klik untuk rincian')+': yield, internal usage, reject'))),
  filmDayOpen?filmDayView():null,
  low||warn?h('div',{class:'card notice '+(low?'bad':'')+' mt'},h('b',{},low?'PET film perlu top up. ':'Sisa 1 roll utuh. '),low?(intact?'':'Tidak ada roll utuh lagi. ')+'Stok '+num3(avail)+' m'+(F.min?', minimum '+num3(F.min)+' m':'')+(F.reorder>0?', ajukan saat '+num3(F.reorder)+' m ('+num(F.reorder/100)+' roll)':'')+'. Ajukan pembelian dan GR.':'Siapkan pembelian PET film berikutnya.'):null,
  table([['Roll',r=>h('span',{},h('b',{},r.lot),h('br'),h('span',{class:'small muted'},'PET film '+Number(r.no)+' dari '+r.inBatch+' · batch '+r.batch))],['Bin',r=>r.state==='terpasang'?'Mesin DTF':r.bin||'-'],['Sisa',r=>num3(r.left)+' m dari '+num3(r.initial)+' m'],['Status',r=>h('span',{class:'tag '+ROLL_STATE[r.state][1]},ROLL_STATE[r.state][0])]],rolls,'Belum ada roll PET film')];}
function filmPanel(){if(!(S.api>=17)||!S.film)return null;const F=S.film,run=is('op','spv'),rec=is('op','spv','cs'),d=F.defaults||{};
 const head=(tag)=>h('div',{class:'row'},h('h2',{style:'margin:0;flex:1'},'PET film di mesin DTF'),tag);
 if(!F.loaded){const rolls=(S.rolls||[]).filter(r=>(S.mainSkus?.dtf||[]).includes(r.sku));
  const pick=sel('Roll PET film',[['','Pilih roll dari rak'],...rolls.map(r=>[r.lot,r.lot+' · '+r.sku+' · bin '+(r.bin||'-')+' · sisa '+num3(r.left)+' m'])],{style:'width:auto'});
  const fresh=h('input',{type:'checkbox',checked:true,'aria-label':'Roll baru, catat test PET film baru'});
  return card(head(h('span',{class:'tag warn'},'Belum ada roll terpasang')),h('p',{class:'small muted'},'Alur: GR (batch dan nomor roll), put away ke rak, loading ke mesin, lalu printing. Semua pemakaian dipotong otomatis dari roll yang terpasang.'),
   run?[h('div',{class:'row mt'},pick,h('label',{class:'row',style:'gap:6px;font-weight:400'},fresh,'Roll baru: catat test PET film baru '+num(d.newfilm)+' cm'),h('button',{class:'pri',onclick:ev=>{if(!pick.value)return toast('Pilih roll.');act(ev,()=>api('POST','/api/film/load',{lot:pick.value,new_test:fresh.checked}),r=>'Roll '+r.lot+' terpasang. Sisa '+num3(r.left)+' m.');}},'Loading ke mesin')),
    rolls.length?null:h('p',{class:'tag warn mt'},'Belum ada roll PET film di rak. Lakukan GR dan put away di menu Stok.')]:null,filmStock(F));}
 const L=F.loaded,pct=L.initial?Math.max(0,Math.min(100,L.left/L.initial*100)):0,nozzle=F.today?.['Cek nozzle'];
 const metric=(t,v,sub,c)=>h('div',{class:'metric'},h('div',{class:'small muted'},t),h('div',{class:'kpi l '+(c||'')},v),sub?h('div',{class:'small muted'},sub):null);
 const actual=h('input',{type:'number',min:0.1,step:0.1,inputmode:'decimal',placeholder:'cm aktual (opsional)','aria-label':'cm aktual',style:'width:170px',value:filmCm,oninput:e=>filmCm=e.target.value});
 const quick=(kind,label,cm)=>h('button',{onclick:ev=>{const again=kind==='nozzle'&&nozzle;if(again&&!confirm('Cek nozzle hari ini sudah dicatat '+nozzle.n+' kali ('+num(nozzle.m*100)+' cm). Catat cek nozzle lagi?'))return;act(ev,async()=>{const r=await api('POST','/api/film/activity',{request_key:uid(),kind,...(again?{again:true}:{}),...(filmCm!==''?{cm:Number(filmCm)}:{})});filmCm='';return r;},r=>label+' '+num(r.cm)+' cm tercatat. Sisa '+cmText(r.left)+'.');},...(kind==='nozzle'&&nozzle?{class:'done',title:'Sudah dicek hari ini'}:{})},label+(kind==='nozzle'&&nozzle?' ✓ sudah hari ini':' (−'+num(cm)+' cm)'));
 const orders=(S.orders||[]).filter(o=>o.service==='dtf'&&['antrian','produksi','curing'].includes(o.status)),orderOpts=first=>[['',first],...orders.map(o=>[o.id,o.id+' · '+o.customer])];
 // Reject juga untuk cetak ulang order yang sudah selesai (customer komplain): film cetak ulang masuk Reject, bukan yield.
 const doneDtf=(S.orders||[]).filter(o=>o.service==='dtf'&&['qc','packing','siap','selesai'].includes(o.status)).slice(-60).reverse(),rejectOpts=[['','Tanpa order'],...orders.map(o=>[o.id,o.id+' · '+o.customer]),...doneDtf.map(o=>[o.id,o.id+' · '+o.customer+' · sudah selesai'])],allDtf=[...orders,...doneDtf];
 const cmIn=aria=>h('input',{type:'number',min:0.1,step:0.1,inputmode:'decimal','aria-label':aria,placeholder:'cm',style:'width:100px'});
 const tpCm=cmIn('Panjang test print (cm)'),tpRes=sel('Hasil test print',[['yield','Bagus, dipakai order (yield)'],['reject','Reject']],{style:'width:auto'}),tpOrder=sel('Order test print',orderOpts('Pilih order'),{style:'width:auto'});
 const rjCm=cmIn('Panjang reject (cm)'),rjWhy=h('input',{list:'alasan-reject',placeholder:'Penyebab reject (wajib)','aria-label':'Penyebab reject'}),rjCust=h('input',{list:'cust-reject',placeholder:'Customer (wajib, atau Internal)','aria-label':'Customer reject'}),rjOrder=sel('Order reject',rejectOpts,{style:'width:auto',onchange:()=>{const o=allDtf.find(x=>x.id===rjOrder.value);rjCust.value=o?o.customer:'';rjCust.disabled=!!o;}});
 const rjLists=[h('datalist',{id:'alasan-reject'},['Cetak ulang reject (permintaan customer)','Tinta meleleh','Warna tidak sesuai','Garis / banding nozzle','Powder tidak rata','Film tergulung / kusut','Salah file / ukuran','Kalibrasi mesin bergeser','Tidak lolos QC','Permintaan cetak ulang store karena baju reject','Refund customer'].map(x=>h('option',{value:x}))),h('datalist',{id:'cust-reject'},['Internal',...new Set((S.orders||[]).filter(o=>o.service==='dtf').slice(-200).map(o=>o.customer))].map(x=>h('option',{value:x})))];
 const bin=sel('Bin tujuan',[['','Pilih bin'],...(S.bins||[]).map(b=>[b.code,b.code+(b.note?' · '+b.note:'')])],{style:'width:auto'}),endCm=h('input',{type:'number',min:0.1,step:0.1,inputmode:'decimal','aria-label':'Margin akhir roll (cm)',placeholder:num(d.end)+' cm (bawaan)',style:'width:150px'});
 const send=(path,body,msg)=>ev=>act(ev,()=>api('POST','/api/film/'+path,body),msg);
 return card(reasonList(),head(h('span',{class:'tag ok'},'Running')),
  h('div',{class:'metrics mt'},metric('Roll terpasang',L.lot,'Batch '+L.batch+' · '+L.sku),metric('Sisa',cmText(L.left),num3(L.left)+' m dari '+num3(L.initial)+' m',pct<10?'down':''),metric('Cek nozzle hari ini',nozzle?'Sudah':'Belum',nozzle?num(nozzle.m*100)+' cm, '+nozzle.n+' kali':'Wajib '+num(d.nozzle)+' cm per hari',nozzle?'up':'down')),
  h('span',{class:'bar mt',role:'img','aria-label':'Sisa '+Math.round(pct)+'%'},h('i',{style:'width:'+pct+'%'})),filmStock(F),
  h('p',{class:'small muted'},'Dipasang '+dt(L.at)+' oleh '+L.by+'. Saat order selesai cetak, area desain dipotong sebagai yield dan kelebihan area print sebagai margin cetak.'),
  rec?[h('h3',{class:'mt'},'Kegiatan harian (internal usage)'),h('div',{class:'row'},quick('nozzle','Cek nozzle',d.nozzle),quick('qc','Test print QC',d.qc),quick('newfilm','Test PET film baru',d.newfilm),actual),
   h('p',{class:'small muted'},'Tombol memotong cm bawaan. Isi cm aktual bila pemakaian berbeda, lalu tekan tombolnya.'),
   h('h3',{class:'mt'},'Test print cetak'),h('div',{class:'row'},tpCm,tpRes,tpOrder,h('button',{onclick:ev=>{if(!(Number(tpCm.value)>0))return toast('Isi panjang test print (cm).');if(tpRes.value==='yield'&&!tpOrder.value)return toast('Pilih order yang memakai hasil test print.');send('activity',{request_key:uid(),kind:'testprint',cm:Number(tpCm.value),result:tpRes.value,order_no:tpOrder.value||undefined},'Test print tercatat sebagai '+(tpRes.value==='yield'?'yield.':'reject.'))(ev);}},'Catat test print')),
   h('p',{class:'small muted'},'Yield: hasil dipakai order, potongan otomatis saat order selesai dikurangi sebesar ini. Reject: masuk kelompok reject.'),
   h('h3',{class:'mt'},'Reject'),rjLists,h('div',{class:'row'},rjCm,rjWhy,rjOrder,rjCust,h('button',{class:'d',onclick:ev=>{if(!(Number(rjCm.value)>0)||!rjWhy.value.trim())return toast('Isi panjang reject (cm) dan penyebabnya.');if(!rjOrder.value&&!rjCust.value.trim())return toast('Isi customer yang terkena reject, atau pilih order. Tulis Internal bila bukan untuk customer.');send('activity',{request_key:uid(),kind:'reject',cm:Number(rjCm.value),note:rjWhy.value,order_no:rjOrder.value||undefined,customer:rjOrder.value?undefined:rjCust.value.trim()},'Reject tercatat dengan penyebab dan customer. Lihat juga di Loss Sales & Log QC.')(ev);}},'Catat reject')),h('p',{class:'small muted'},'Pilih order bila reject untuk order tertentu (customer terisi otomatis), termasuk order yang sudah selesai. Cetak ulang karena reject kemarin: pilih order lamanya, penyebab "Cetak ulang reject", isi panjang film cetak ulang; meter itu masuk Reject, bukan yield. Tanpa order, isi nama customer atau Internal.'),
   h('h3',{class:'mt'},'Lepas roll'),run?h('div',{class:'row'},bin,h('button',{onclick:ev=>{if(!bin.value)return toast('Pilih bin tujuan.');send('unload',{bin:bin.value},'Roll dikembalikan ke bin '+bin.value+'.')(ev);}},'Kembalikan ke rak')):null,
   h('div',{class:'row mt'},endCm,h('button',{class:'d',onclick:ev=>{if(!confirm('Roll '+L.lot+' habis? Margin akhir dipotong dan sisa dicatat sebagai selisih.'))return;send('unload',{finish:true,...(endCm.value!==''?{cm:Number(endCm.value)}:{})},'Roll '+L.lot+' habis. Pasang roll berikutnya.')(ev);}},'Roll habis (margin akhir)')),
   h('p',{class:'small muted'},'Roll habis memotong margin akhir '+num(d.end)+' cm (atau aktual). Sisa catatan di luar itu masuk kelompok selisih agar terlihat di laporan.')]:null);}

// Hasil cetak DTF saat selesai: FG, reject sebagian (cm area reject), atau reject total. Bagian reject dicetak ulang di order yang sama tanpa tagihan baru.
const RESULT_CAUSES=['Tinta meleleh','Warna tidak sesuai','Garis / banding nozzle','Powder tidak rata','Film tergulung / kusut','Salah file / ukuran','Kalibrasi mesin bergeser','Tinta putih tipis','Tidak lolos QC'];
function resultPick(o,f){if(!(o.stage==='dtf'&&S.api>=24))return null;f.result=f.result||'fg';const cm=Math.round((o.reworkM??o.meter)*1000)/10;
 const btn=(k,t)=>h('button',{type:'button','aria-pressed':String(f.result===k),onclick:()=>{f.result=k;render();}},t);
 return h('div',{class:'mt'},h('h3',{},'Hasil cetak'),h('div',{class:'tabs'},btn('fg',S.api>=24?'Aman, lanjut curing':'FG (semua bagus)'),btn('partial','Reject sebagian'),btn('total','Reject total')),
  h('datalist',{id:'alasan-hasil'},RESULT_CAUSES.map(x=>h('option',{value:x}))),
  f.result==='fg'?h('p',{class:'small muted'},'Hasil cetak aman. Order lanjut curing (±'+num(S.settings.cureDtf??10)+' menit) dan mesin langsung bebas untuk order berikutnya. Tekan Selesai curing untuk masuk QC.'):h('div',{},
   h('div',{class:'f'},f.result==='partial'?lab('Area reject (cm, dari '+num(cm)+' cm)',h('input',{'aria-label':'Area reject cm',type:'number',min:0,step:'0.1',inputmode:'decimal',placeholder:'0',value:f.rejectCm||'',oninput:e=>f.rejectCm=e.target.value})):null,
    lab('Penyebab reject',h('input',{'aria-label':'Penyebab reject',list:'alasan-hasil',placeholder:'pilih atau tulis',value:f.reason||'',oninput:e=>f.reason=e.target.value}))),
   h('p',{class:'small muted'},(f.result==='partial'?'Area reject masuk Reject, sisanya yield. ':'Seluruh area desain ('+num(cm)+' cm) masuk Reject. ')+'Order '+o.id+' kembali ke antrian cetak ulang dengan nomor yang sama, hanya area reject yang dicetak. Tidak jadi order baru dan tidak ada tagihan baru.')));}
function resultBody(o,f){if(!(o.stage==='dtf'&&S.api>=24)||!f.result||f.result==='fg')return{};const why=(f.reason||'').trim();if(!why)throw new Error('Isi penyebab reject.');
 if(f.result==='total')return{result:'total',reason:why};const cm=Number(f.rejectCm);if(!(cm>0))throw new Error('Isi area reject dalam cm.');if(cm>=Math.round((o.reworkM??o.meter)*1000)/10)throw new Error('Area reject sama dengan atau lebih dari area desain. Pilih Reject total.');return{result:'partial',reject_cm:Math.round(cm*10)/10,reason:why};}
const resultMsg=(r,ok)=>r.next==='curing'?'Hasil aman. Order masuk curing dan mesin bebas untuk order berikutnya. Tekan Selesai curing setelah rampung.':r.next==='cetak_ulang'?(r.result==='total'?'Reject total':'Reject sebagian')+' '+num(Math.round(r.reject_m*1000)/10)+' cm tercatat. Order kembali ke antrian cetak ulang, tanpa tagihan baru.':ok;
// Selesai print sublim dengan roll kertas terpasang: kertas dipotong otomatis sepanjang meter order, tinta sublim ikut per meter kertas.
function paperFinishCard(o,P){const L=P.loaded,m=o.reworkM??o.meter;
 return h('div',{class:'card finish',id:'finish'},h('div',{class:'row'},h('h2',{},'Selesaikan '+o.id+' · '+o.customer),h('span',{class:'tag'},MACHINES.subp.n),h('button',{onclick:()=>{finishForm=null;render();}},'Batal')),
  h('p',{},'Kertas sublim dipotong otomatis dari roll terpasang ',h('b',{},L.lot),' (sisa '+num3(L.left)+' m): ',h('b',{},num3(m)+' m'),o.reworkM?' (cetak ulang).':'.'),
  h('p',{class:'small muted'},'Tinta sublim yang terpasang ikut berkurang sesuai "pakai per m kertas" di Master SKU. Bila roll habis di tengah order, pakai isi manual per roll.'),
  m>L.left?h('p',{class:'tag bad'},'Sisa roll kurang dari kebutuhan. Isi manual per roll.'):null,
  h('div',{class:'row mt'},h('button',{class:'pri big',onclick:ev=>act(ev,async()=>{const r=await api('POST',`/api/orders/${o.dbId}/finish`,{});finishForm=null;return r;},'Print selesai. Kertas dipotong otomatis, order lanjut ke antrian press.')},'Simpan dan selesaikan'),h('button',{onclick:()=>{finishForm.manual=true;render();}},'Isi manual per roll')));}
// Selesai cetak DTF dengan roll terpasang: potong otomatis, tanpa isi per roll.
function autoFinishCard(o){const L=S.film.loaded,f=finishForm,y=o.reworkM??o.meter,m=o.reworkM?((S.settings.filmGapCm??2)+(S.settings.filmNameCm??2))/100:Math.max(0,Math.round(((o.filmM??o.meter)-o.meter)*1000)/1000),total=Math.round((y+m)*1000)/1000;
 return h('div',{class:'card finish',id:'finish'},h('div',{class:'row'},h('h2',{},'Selesaikan '+o.id+' · '+o.customer),h('span',{class:'tag'},MACHINES.dtf.n),h('button',{onclick:()=>{finishForm=null;render();}},'Batal')),
  h('p',{},'PET film dipotong otomatis dari roll terpasang ',h('b',{},L.lot),' (sisa '+num3(L.left)+' m).'),
  table([['Kategori',x=>x[0]],['Meter',x=>h('b',{},num3(x[1])+' m')]],[[o.reworkM?'Yield (cetak ulang)':'Yield (area desain, ditagihkan)',y],['Margin cetak (area print − area desain)',m],['Total terpotong',total]]),
  h('p',{class:'small muted'},'Test print yang sudah dicatat sebagai yield untuk order ini tidak dipotong lagi. Bila roll habis di tengah order, pakai isi manual per roll.'),
  total>L.left?h('p',{class:'tag bad'},'Sisa roll kurang dari kebutuhan. Isi manual per roll.'):null,
  resultPick(o,f),
  h('div',{class:'row mt'},h('button',{class:'pri big',onclick:ev=>{let extra;try{extra=resultBody(o,f);}catch(e){return toast(e.message);}act(ev,async()=>{const r=await api('POST',`/api/orders/${o.dbId}/finish`,extra);finishForm=null;return r;},r=>resultMsg(r,'Selesai. PET film dipotong otomatis, order menunggu QC.'));}},'Simpan dan selesaikan'),h('button',{onclick:()=>{f.manual=true;render();}},'Isi manual per roll')));}

// Laporan per batch: GR, yield, internal usage, reject, selisih, sisa.
let filmRep=null,filmRepBusy=false,filmBatch='';
function loadFilmReport(){if(filmRepBusy)return;filmRepBusy=true;api('POST','/api/film/report',{}).then(r=>{filmRep=r;}).catch(oops).finally(()=>{filmRepBusy=false;render();});}
function filmReportView(){if(!(S.api>=17))return card(h('p',{},'Laporan PET film per batch aktif setelah Code.gs diperbarui.'));
 if(!filmRep){loadFilmReport();return card(h('p',{class:'muted'},'Memuat laporan PET film...'));}
 const R=filmRep,m=v=>num3(v)+' m',share=(v,t)=>t>0?' ('+num(Math.round(v/t*1000)/10)+'%)':'';
 const cols=[['Batch',b=>h('span',{},h('b',{},b.batch),b.running?h('span',{class:'tag ok'},'Running'):null,h('br'),h('span',{class:'small muted'},b.sku+' · '+b.rolls+' roll'))],['Diterima',b=>dt(b.received)],['GR',b=>m(b.initial)],['Yield',b=>h('span',{},h('b',{},m(b.yield)),h('span',{class:'small muted'},share(b.yield,b.used)))],['Internal usage',b=>m(b.internal)+share(b.internal,b.used)],['Reject',b=>m(b.reject)+share(b.reject,b.used)],['Selisih',b=>m(b.selisih)],['Sisa',b=>m(b.left)],['Rincian',b=>h('button',{onclick:()=>{filmBatch=filmBatch===b.batch?'':b.batch;render();}},filmBatch===b.batch?'Tutup':'Lihat roll')]];
 const rolls=R.rolls.filter(r=>r.batch===filmBatch),types=[...new Set(rolls.flatMap(r=>Object.keys(r.types)))];
 const tot=R.batches.reduce((a,b)=>{for(const k of['initial','yield','internal','reject','selisih','left','used'])a[k]=(a[k]||0)+b[k];return a;},{});
 const csv=()=>downloadSheets('Tigalapan-Grafika-pet-film-'+S.today+'.csv',['Tigalapan Grafika Print Hub - PET film per batch','Diunduh '+new Date().toLocaleString('id-ID')],[
  ['Per batch',['Batch','SKU','Roll','Running','Diterima','GR (m)','Yield (m)','Internal usage (m)','Reject (m)','Selisih (m)','Sisa (m)','Yield (%)'],R.batches.map(b=>[b.batch,b.sku,b.rolls,b.running?'Ya':'',dt(b.received),b.initial,b.yield,b.internal,b.reject,b.selisih,b.left,b.yieldPct??''])],
  ['Per roll',['ID roll','Batch','SKU','Lokasi','GR (m)','Yield (m)','Internal usage (m)','Reject (m)','Selisih (m)','Sisa (m)','Rincian'],R.rolls.map(r=>[r.lot,r.batch,r.sku,r.place,r.initial,r.yield,r.internal,r.reject,r.selisih,r.left,Object.entries(r.types).map(([t,q])=>t+' '+q).join('; ')])]]);
 return[card(h('div',{class:'row'},h('h2',{style:'margin:0;flex:1'},'PET film per batch'),h('button',{onclick:()=>{filmRep=null;render();}},'Muat ulang'),h('button',{class:'pri',onclick:csv},'Unduh Excel (CSV)')),
   h('p',{class:'small muted'},'Yield = area desain yang ditagihkan (good issue). Internal usage = cek nozzle, test print QC, test PET film baru, margin cetak, margin akhir roll. Reject = reject, refund, waste. Selisih = sisa dibuang, opname, atau Cycle Count.'),
   R.batches.length?h('div',{class:'metrics mt'},[['GR',tot.initial],['Yield',tot.yield],['Internal usage',tot.internal],['Reject',tot.reject],['Sisa di rak dan mesin',tot.left]].map(([t,v])=>h('div',{class:'metric'},h('div',{class:'small muted'},t),h('div',{class:'kpi l'},m(v)),t!=='GR'&&t!=='Sisa di rak dan mesin'?h('div',{class:'small muted'},share(v,tot.used).trim()||'-'):null))):null,
   table(cols,R.batches,'Belum ada roll PET film. Lakukan GR dengan nomor batch.')),
  filmBatch?card(h('h2',{},'Roll batch '+filmBatch),table([['ID roll',r=>h('b',{},r.lot)],['Lokasi',r=>r.status==='running'?h('span',{class:'tag ok'},'Mesin DTF'):r.place],['GR',r=>m(r.initial)],['Yield',r=>m(r.yield)],['Internal usage',r=>m(r.internal)],['Reject',r=>m(r.reject)],['Selisih',r=>m(r.selisih)],['Sisa',r=>m(r.left)],['Yield %',r=>r.yieldPct==null?'-':num(r.yieldPct)+'%']],rolls),
   types.length?table([['Jenis',t=>t],...rolls.map(r=>[r.lot,t=>r.types[t]?cmText(r.types[t]):'-'])],types):null):null];}
// ---------- Grafik tambahan: garis dengan pembanding, donat, dan batang target ----------
/** Grafik garis: periode ini (garis tebal) dibanding periode lalu (garis putus-putus), satu sumbu, crosshair dan tooltip. */
function lineChart(rows,prev,{key,format=num,axis=compact,label,name=bucketName,prevName='Periode lalu',curName='Periode ini'}){
 const tip=h('div',{class:'ctip',hidden:true}),plot=h('div',{class:'plot'}),box=h('div',{class:'chart'},h('div',{class:'legend'},h('span',{},h('i',{class:'c-value'}),curName),prev?h('span',{},h('i',{class:'c-prev'}),prevName):null),plot,tip);
 let drawn=0;
 function draw(){const W=Math.floor(plot.clientWidth)||640;if(W===drawn)return;drawn=W;
  const H=220,L=54,R=10,B=24,T=10,n=Math.max(rows.length,prev?prev.length:0),vals=[...rows.map(r=>r[key]),...(prev||[]).map(r=>r[key])];
  const max=niceMax(Math.max(0,...vals)),x=i=>L+(n<=1?(W-L-R)/2:i*(W-L-R)/(n-1)),y=v=>T+(H-T-B)*(1-v/max);
  const svg=se('svg',{width:W,height:H,viewBox:'0 0 '+W+' '+H,role:'img','aria-label':label});
  for(let i=0;i<=4;i++){const v=max*i/4,yy=y(v);svg.append(se('line',{x1:L,x2:W-R,y1:yy,y2:yy,class:i?'grid-line':'base-line'}),se('text',{x:L-8,y:yy+4,'text-anchor':'end'},axis(v)));}
  const path=list=>list.map((r,i)=>(i?'L':'M')+x(i).toFixed(1)+' '+y(r[key]).toFixed(1)).join('');
  if(prev&&prev.length)svg.append(se('path',{d:path(prev),class:'ln prev'}));
  if(rows.length){svg.append(se('path',{d:'M'+x(0)+' '+y(0)+path(rows).replace(/^M/,'L')+'L'+x(rows.length-1)+' '+y(0)+'Z',class:'area'}),se('path',{d:path(rows),class:'ln cur'}));
   const last=rows.length-1;svg.append(se('circle',{cx:x(last),cy:y(rows[last][key]),r:4,class:'dot'}));}
  const every=Math.max(1,Math.ceil(46/((W-L-R)/Math.max(1,n))));
  rows.forEach((r,i)=>{if(i%every===0||i===rows.length-1&&n<=16)svg.append(se('text',{x:x(i),y:H-6,'text-anchor':i===0?'start':i===n-1?'end':'middle'},name(r.key)));});
  const cross=se('line',{y1:T,y2:H-B,class:'cross',visibility:'hidden'}),mark=se('circle',{r:5,class:'dot',visibility:'hidden'});svg.append(cross,mark);
  const hit=se('rect',{x:L,y:T,width:W-L-R,height:H-T-B,class:'hit lnhit',tabindex:0,'aria-label':label});
  const at=i=>{i=Math.max(0,Math.min(n-1,i));const r=rows[i],p=prev?.[i];cross.setAttribute('x1',x(i));cross.setAttribute('x2',x(i));cross.setAttribute('visibility','visible');
   if(r){mark.setAttribute('cx',x(i));mark.setAttribute('cy',y(r[key]));mark.setAttribute('visibility','visible');}else mark.setAttribute('visibility','hidden');
   tip.replaceChildren(r?h('b',{},name(r.key,true)):null,r?h('span',{},h('i',{class:'c-value'}),curName+': ',h('b',{},format(r[key]))):null,p?h('span',{},h('i',{class:'c-prev'}),prevName+(p.key?' ('+name(p.key,true)+')':'')+': ',h('b',{},format(p[key]))):null);
   tip.hidden=false;const half=tip.offsetWidth/2;tip.style.left=Math.max(half,Math.min(W-half,x(i)))+'px';};
  let idx=rows.length-1;
  hit.addEventListener('pointermove',e=>{const b=svg.getBoundingClientRect();idx=Math.round((e.clientX-b.left-L)/((W-L-R)/Math.max(1,n-1)));at(idx);});
  hit.addEventListener('focus',()=>at(idx));hit.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();idx=Math.max(0,Math.min(n-1,idx+(e.key==='ArrowRight'?1:-1)));at(idx);}});
  for(const ev of['pointerleave','blur'])hit.addEventListener(ev,()=>{tip.hidden=true;cross.setAttribute('visibility','hidden');mark.setAttribute('visibility','hidden');});
  svg.append(hit);plot.replaceChildren(svg);}
 setTimeout(draw,0);if(window.ResizeObserver)new ResizeObserver(draw).observe(plot);
 return box;}
/** Donat porsi (maksimal 6 bagian + Lainnya), dengan total di tengah dan legenda bernilai. Warna mengikuti nama, bukan urutan. */
const DONUT_SLOTS=['k1','k2','k3','k4','k5','k6'];
function donutChart(items,{format=num,center='Total',colorOf}){
 const list=items.filter(i=>i.value>0).sort((a,b)=>b.value-a.value);if(!list.length)return h('p',{class:'muted'},'Belum ada data');
 const top=list.length>6?[...list.slice(0,5),{name:'Lainnya',value:list.slice(5).reduce((a,i)=>a+i.value,0),other:true}]:list;
 const total=top.reduce((a,i)=>a+i.value,0),R=70,r=46,C=80,tip=h('div',{class:'ctip',hidden:true});
 const cls=(it,i)=>it.other?'k-other':colorOf?colorOf(it.name):DONUT_SLOTS[i%6];
 const svg=se('svg',{width:160,height:160,viewBox:'0 0 160 160',role:'img','aria-label':center+' '+format(total)});
 let a0=-Math.PI/2;
 top.forEach((it,i)=>{const frac=it.value/total,a1=a0+frac*Math.PI*2,big=frac>.5?1:0,pt=(rad,ang)=>(C+rad*Math.cos(ang)).toFixed(2)+' '+(C+rad*Math.sin(ang)).toFixed(2);
  const d=frac>=.9999?'M'+pt(R,0)+'A'+R+' '+R+' 0 1 1 '+pt(R,Math.PI)+'A'+R+' '+R+' 0 1 1 '+pt(R,0)+'M'+pt(r,0)+'A'+r+' '+r+' 0 1 0 '+pt(r,Math.PI)+'A'+r+' '+r+' 0 1 0 '+pt(r,0)+'Z'
   :'M'+pt(R,a0)+'A'+R+' '+R+' 0 '+big+' 1 '+pt(R,a1)+'L'+pt(r,a1)+'A'+r+' '+r+' 0 '+big+' 0 '+pt(r,a0)+'Z';
  const seg=se('path',{d,class:'seg-d '+cls(it,i),tabindex:0,'aria-label':it.name+': '+format(it.value)+' ('+share(it.value,total)+')'});
  const show=()=>{tip.replaceChildren(h('b',{},it.name),h('span',{},format(it.value)+' · '+share(it.value,total)));tip.hidden=false;tip.style.left='80px';};
  for(const ev of['pointerenter','focus'])seg.addEventListener(ev,show);for(const ev of['pointerleave','blur'])seg.addEventListener(ev,()=>tip.hidden=true);
  svg.append(seg);a0=a1;});
 svg.append(se('text',{x:C,y:C-4,'text-anchor':'middle',class:'dc-label'},center),se('text',{x:C,y:C+16,'text-anchor':'middle',class:'dc-value'},compact(total)));
 return h('div',{class:'donut'},h('div',{class:'chart dwrap'},svg,tip),h('ul',{class:'dlegend'},top.map((it,i)=>h('li',{},h('i',{class:cls(it,i)}),h('span',{class:'name'},it.name),h('b',{},format(it.value)),h('small',{},share(it.value,total))))));}
/** Batang capaian: isi = nilai, garis = target. */
function bulletBar(actual,target,dir){if(actual==null)return h('div',{class:'bullet empty'});const max=Math.max(actual,target||0)*1.15||1;
 return h('div',{class:'bullet',role:'img','aria-label':'Capaian '+num(actual)+(target!=null?' dari target '+num(target):'')},h('i',{class:'fill'+(target==null?'':(dir==='up'?actual>=target:actual<=target)?' ok':' bad'),style:'width:'+Math.min(100,actual/max*100)+'%'}),target!=null?h('b',{class:'target',style:'left:'+Math.min(100,target/max*100)+'%'}):null);}

// ---------- KPI ----------
const KPI_STATUS={ok:['✓ Tercapai','ok'],bad:['✕ Belum tercapai','bad'],notarget:['Target belum diatur','warn'],nodata:['Belum ada data','']};
const kpiFmt=(unit,v)=>v==null?'-':unit==='rp'?money(v):unit==='m'?num(v)+' m':num(v)+'%';
let kpiEdit='';
function kpiCard(k,r){const st=KPI_STATUS[k.status],can=is('manager','spv','fat');
 const editing=kpiEdit===k.key,box=h('textarea',{rows:2,maxlength:500,placeholder:'Penyebab dan tindak lanjut, contoh: suhu curing turun, servis heater Senin','aria-label':'Catatan '+k.name},k.note?.text||'');
 const save=ev=>act(ev,async()=>{await api('POST','/api/analytics/note',{period:r.period,date:r.date,kpi:k.key,note:box.value.trim()||undefined});kpiEdit='';ana.key='';},'Catatan KPI tersimpan.');
 return h('div',{class:'kcard '+(k.status==='ok'?'is-ok':k.status==='bad'?'is-bad':'')},
  h('div',{class:'row'},h('b',{class:'kname'},k.name),h('span',{class:'tag '+st[1]},st[0])),
  h('div',{class:'kval'},kpiFmt(k.unit,k.actual)),
  bulletBar(k.actual,k.target,k.dir),
  h('div',{class:'small muted'},'Target '+(k.dir==='up'?'minimal ':'maksimal ')+(k.target==null?'belum diatur':kpiFmt(k.unit,k.target))+(k.auto?' (70% kapasitas)':'')+' · bobot '+num(k.weight)+'%'),
  h('div',{class:'small'},k.previous==null?h('span',{class:'muted'},'Periode lalu: -'):[h('span',{class:'muted'},'Periode lalu '+kpiFmt(k.unit,k.previous)+' '),k.previous?delta(k.actual,k.previous,k.dir==='up'):null]),
  h('details',{class:'kformula'},h('summary',{},'Rumus'),h('p',{class:'small muted'},k.formula)),
  editing?h('div',{class:'knote'},box,h('div',{class:'row'},h('button',{class:'pri',onclick:save},'Simpan catatan'),h('button',{onclick:()=>{kpiEdit='';render();}},'Batal')))
   :k.note?.text?h('div',{class:'knote'},h('div',{class:'small'},h('b',{},'Catatan: '),k.note.text),h('div',{class:'small muted'},k.note.by+' · '+dt(k.note.at)),can?h('button',{class:'noprint link',onclick:()=>{kpiEdit=k.key;render();}},'Ubah catatan'):null)
   :can&&(k.status==='bad'||k.status==='ok')?h('button',{class:'noprint link',onclick:()=>{kpiEdit=k.key;render();}},k.status==='bad'?'Tulis penyebab dan tindak lanjut':'Tulis catatan'):null);}
function kpiSection(r){const K=r.kpi;if(!K)return card(h('p',{class:'muted'},'KPI aktif setelah Code.gs diperbarui.'));
 const hit=K.items.filter(i=>i.status==='ok').length,miss=K.items.filter(i=>i.status==='bad').length;
 return[h('h2',{class:'mt'},'KPI'),
  h('div',{class:'kpihead'},h('div',{class:'metric score'},h('div',{class:'small muted'},'Skor KPI berbobot'),h('div',{class:'kpi big'},K.score==null?'-':num(K.score)),delta(K.score,K.previousScore),h('span',{class:'small muted'},'dari 100 · '+hit+' tercapai, '+miss+' belum'+(K.weightUsed<K.weightTotal?' · bobot terhitung '+num(K.weightUsed)+' dari '+num(K.weightTotal)+'% (sisanya belum ada data atau target)':''))),
   card(h('h3',{},'Capaian per KPI'),barList(K.items.filter(i=>i.score!=null).map(i=>({name:i.name,value:Math.round(i.score*1000)/10,note:'bobot '+num(i.weight)+'%'})),{format:v=>num(v)+'%',empty:'Belum ada KPI dengan target dan data'}),h('p',{class:'small muted'},'Capaian = nilai dibanding target (maksimal 100%). Skor = rata-rata capaian dikali bobot. Target dan bobot diubah di Pengaturan.'))),
  h('div',{class:'kgrid'},K.items.map(k=>kpiCard(k,r)))];}

// ---------- Analysis ----------
function compareCards(r){if(!r.trend)return trendCards(r);
 if(r.period==='day')return trendCards(r);
 const prev=r.trendPrevious,label={week:'minggu lalu',month:'bulan lalu',year:'tahun lalu'}[r.period];
 const out=r.trend.filter(x=>x.key<=S.today.slice(0,x.key.length)).map(x=>({...x,meter:Math.round((x.dtf+x.sub)*10)/10})),before=prev?prev.map(x=>({...x,meter:Math.round((x.dtf+x.sub)*10)/10})):null;
 const cum=(list,k)=>{let a=0;return list.map(x=>({key:x.key,[k]:a+=x[k]}));};
 return[h('div',{class:'grid2'},card(h('h2',{},'Nilai order kumulatif'),h('p',{class:'small muted'},'Dibanding '+label+' pada hari/bulan yang sama.'),lineChart(cum(out,'value'),before&&cum(before,'value'),{key:'value',format:money,label:'Nilai order kumulatif dibanding '+label,prevName:label[0].toUpperCase()+label.slice(1)})),
   card(h('h2',{},'Meter selesai kumulatif'),h('p',{class:'small muted'},'DTF + Sublim, dibanding '+label+'.'),lineChart(cum(out,'meter'),before&&cum(before,'meter'),{key:'meter',format:v=>num(Math.round(v*10)/10)+' m',label:'Meter selesai kumulatif dibanding '+label,prevName:label[0].toUpperCase()+label.slice(1)}))),
  trendCards(r)];}
function supportCards(r){const c=r.current,p=r.previous;if(!c.printMinPerM)return null;
 return[h('h2',{class:'mt'},'Indikator pendukung'),h('div',{class:'metrics'},
  metric('Waktu cetak DTF per meter',c.printMinPerM.dtf==null?'Belum ada data':num(c.printMinPerM.dtf)+' menit',delta(c.printMinPerM.dtf,p.printMinPerM.dtf,false),h('span',{class:'small muted'},'mulai cetak sampai selesai, ÷ meter')),
  metric('Waktu cetak Sublim per meter',c.printMinPerM.sub==null?'Belum ada data':num(c.printMinPerM.sub)+' menit',delta(c.printMinPerM.sub,p.printMinPerM.sub,false)),
  metric('Yield PET film',c.film?.yield==null?'Belum ada data':num(c.film.yield)+'%',delta(c.film?.yield,p.film?.yield)),
  metric('Akurasi stok (Cycle Count)',pctText(c.stock.pct),h('span',{class:'small muted'},c.stock.accurate+' dari '+c.stock.lines+' roll/kemasan dalam toleransi 2%')))];}
function salesDonuts(c){const by=list=>list.map(x=>({name:SALES_NAME[x.key]||x.key,value:x.value}));
 return h('div',{class:'grid3'},card(h('h3',{},'Per layanan'),donutChart(by(c.sales.service),{format:money,center:'Nilai order',colorOf:n=>n==='DTF'?'c-dtf':'c-sub'})),card(h('h3',{},'Per jenis customer'),donutChart(by(c.sales.type),{format:money,center:'Nilai order'})),card(h('h3',{},'Per sumber order'),donutChart(by(c.sales.source),{format:money,center:'Nilai order',colorOf:sourceColor})));}
const SOURCE_SLOT={'DTF Pro':'k1',Moka:'k2',WhatsApp:'k3','Datang langsung':'k4',Toko:'k5'};
const sourceColor=n=>SOURCE_SLOT[n]||'k6';

// ---------- Report: satu tempat untuk apa yang terjadi (gabungan Laporan Harian) ----------
let rep={from:'',to:'',svc:'all',store:'all',data:null,error:'',loading:false,key:''};
const repKey=()=>rep.from+'_'+rep.to;
const repFull=()=>is()||S.pages.includes('laporan');
const repProd=()=>is()||S.pages.includes('harian');
async function loadReport(){const key=repKey();rep={...rep,loading:true,error:'',key};
 try{const data=await api('POST','/api/report',{from:rep.from,to:rep.to});if(rep.key!==key)return;rep={...rep,data,loading:false};}
 catch(e){if(rep.key!==key)return;rep={...rep,data:null,loading:false,error:e.message};}
 if(location.hash==='#laporan')render();}
const ymdAdd=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
const daysOf=(a,b)=>{const out=[];for(let d=a;d<=b&&out.length<400;d=ymdAdd(d,1))out.push(d);return out;};
const USE_GROUP=t=>t==='Produksi'?'Produksi (bagus)':['Cek nozzle','Test print QC','Test PET film baru','Margin akhir roll','Margin cetak','Pakai per m film','Internal','Test maintenance'].includes(t)?'Internal usage':t==='Test print'?'Test print':t==='Reject'?'Reject':t==='Waste'?'Waste':'Lainnya';
const USE_COLS=['Produksi (bagus)','Internal usage','Test print','Reject','Waste','Lainnya'];
function repView(D){const f=o=>(rep.svc==='all'||o.service===rep.svc)&&(rep.store==='all'||o.store===rep.store);
 const inRange=d=>d&&d>=D.from&&d<=D.to,orders=D.orders.filter(f),created=orders.filter(o=>inRange(o.day)&&o.status!=='ditolak'),done=orders.filter(o=>inRange(o.doneDay));
 const pays=D.payments.filter(f),rejects=D.rejects.filter(x=>(rep.svc==='all'||x.service===rep.svc)&&(rep.store==='all'||x.store===rep.store));
 const usage=D.usage.filter(u=>rep.svc==='all'||(rep.svc==='dtf'?u.machine==='dtf':u.machine!=='dtf')),loss=rep.store==='all'?D.loss:[];
 const meter=list=>Math.round(sumOf(list,o=>o.meter)*100)/100,doneM=meter(done),rejectM=Math.round(sumOf(rejects,x=>x.meter)*10)/10;
 const single=D.from===D.to;
 // Per hari (atau per jam bila satu hari).
 const hourOf=t=>new Date(t).toLocaleTimeString('en-GB',{timeZone:'Asia/Makassar',hour:'2-digit'});
 const keys=single?Array.from({length:15},(_,i)=>String(i+8).padStart(2,'0')):daysOf(D.from,D.to);
 const kOf=single?(o,t)=>hourOf(t):(o,d)=>d;
 const rows=keys.map(k=>({key:k,value:sumOf(created.filter(o=>kOf(o,single?o.created:o.day)===k),o=>o.total),paid:sumOf(pays.filter(p=>kOf(p,single?p.at:p.day)===k),p=>p.amount),
  dtf:Math.round(sumOf(done.filter(o=>o.service==='dtf'&&kOf(o,single?o.finished:o.doneDay)===k),o=>o.meter)*10)/10,sub:Math.round(sumOf(done.filter(o=>o.service==='sub'&&kOf(o,single?o.finished:o.doneDay)===k),o=>o.meter)*10)/10}));
 const nameOfKey=single?(k,long)=>long?'Pukul '+k+'.00 - '+k+'.59':k+'.00':bucketName;
 const group=(list,get)=>{const m=new Map();for(const o of list){const k=get(o)||'-',x=m.get(k)||m.set(k,{name:k,value:0,orders:0,meter:0}).get(k);x.value+=o.total;x.orders++;x.meter=Math.round((x.meter+o.meter)*100)/100;}return[...m.values()].sort((a,b)=>b.value-a.value);};
 const bySku=new Map();for(const u of usage){const x=bySku.get(u.sku)||bySku.set(u.sku,{sku:u.sku,name:u.name,unit:u.unit,total:0,...Object.fromEntries(USE_COLS.map(c=>[c,0]))}).get(u.sku);const g=USE_GROUP(u.type);x[g]=Math.round((x[g]+u.qty)*1000)/1000;x.total=Math.round((x.total+u.qty)*1000)/1000;}
 const skus=[...bySku.values()].sort((a,b)=>a.sku<b.sku?-1:1),unitName=u=>u==='meter'?'m':u;
 const per=x=>x.orders+' order · '+num(x.meter)+' m';
 const adjust=D.adjust?D.adjust.filter(u=>rep.svc==='all'||(rep.svc==='dtf'?u.machine==='dtf':u.machine!=='dtf')):null,adjMap=new Map();
 for(const a of adjust||[]){const x=adjMap.get(a.sku)||adjMap.set(a.sku,{sku:a.sku,name:a.name,unit:a.unit,plus:0,minus:0,net:0}).get(a.sku);if(a.qty>0)x.plus=Math.round((x.plus+a.qty)*1000)/1000;else x.minus=Math.round((x.minus-a.qty)*1000)/1000;x.net=Math.round((x.plus-x.minus)*1000)/1000;}
 const adjBySku=[...adjMap.values()].sort((a,b)=>a.sku<b.sku?-1:1);
 // Maintenance mesin: lama berhenti, jam produksi hilang, dan penyebab terbanyak.
 const maint=D.maintenance?D.maintenance.filter(x=>rep.svc==='all'||(rep.svc==='dtf'?x.machine==='dtf':x.machine!=='dtf')):null;
 const mtBy=(key,list)=>{const mp=new Map();for(const x of list){const k=key(x),y=mp.get(k)||mp.set(k,{name:k,count:0,minutes:0,lost:0,film:0,reject:0}).get(k);y.count++;y.minutes+=x.minutes;y.lost+=x.lost;y.film+=x.filmCm;y.reject+=x.rejectCm;}return[...mp.values()].sort((a,b)=>b.lost-a.lost||b.minutes-a.minutes);};
 const mtMachines=maint?mtBy(x=>MACHINES[x.machine]?.n||x.machine,maint):[],mtCauses=maint?mtBy(x=>x.cause,maint):[];
 return{created,done,pays,rejects,skus,loss,rows,adjust:adjust||[],maint:maint||[],mtMachines,mtCauses,
  view:[h('div',{class:'stats rep'},
   stat('plusbox','Order masuk',num(created.length),num(meter(created))+' m dipesan'),stat('coins','Nilai order',money(sumOf(created,o=>o.total)),'DTF '+money(sumOf(created.filter(o=>o.service==='dtf'),o=>o.total))),
   stat('wallet','Pembayaran diterima',money(sumOf(pays,p=>p.amount)),pays.length+' pembayaran (DTF Pro dianggap lunas)'),stat('layers','Meter selesai produksi',num(doneM)+' m','DTF '+num(meter(done.filter(o=>o.service==='dtf')))+' m · Sublim '+num(meter(done.filter(o=>o.service==='sub')))+' m'),
   stat('alert','Reject',num(rejectM)+' m',doneM?share(rejectM,doneM)+' dari meter selesai':'Belum ada produksi'),stat('trend','Loss sales',money(sumOf(loss,l=>l.value)),loss.length+' kejadian')),
   h('div',{class:'grid2'},card(h('h2',{},'Nilai order dan pembayaran'),h('p',{class:'small muted'},single?'Per jam pada '+longDate(D.from)+'.':'Per hari.'),columnChart(rows,[{key:'value',name:'Nilai order',cls:'c-value'},{key:'paid',name:'Pembayaran diterima',cls:'c-paid'}],{format:money,label:'Nilai order dan pembayaran',name:nameOfKey})),
    card(h('h2',{},'Meter selesai produksi'),h('p',{class:'small muted'},single?'Per jam.':'Per hari, dalam meter.'),columnChart(rows,[{key:'dtf',name:'DTF',cls:'c-dtf'},{key:'sub',name:'Sublim',cls:'c-sub'}],{stacked:true,format:v=>num(v)+' m',label:'Meter selesai DTF dan Sublim',name:nameOfKey}))),
   h('div',{class:'grid3'},card(h('h3',{},'Nilai order per sumber'),donutChart(group(created,o=>o.source),{format:money,center:'Nilai order',colorOf:sourceColor})),
    card(h('h3',{},'Nilai order per toko'),donutChart(group(created,o=>o.store==='-'?'Tanpa toko':o.store),{format:money,center:'Nilai order'})),
    card(h('h3',{},'10 customer terbesar'),barList(group(created,o=>o.customer).slice(0,10).map(x=>({...x,note:per(x)})),{format:money,empty:'Belum ada order'}))),
   card(h('div',{class:'row'},h('h2',{},'Daftar order'),h('span',{class:'tag'},created.length+' masuk · '+done.length+' selesai')),h('p',{class:'small muted'},'Order yang masuk atau selesai pada rentang ini. Menampilkan 200 terbaru; semua baris ada di unduhan CSV.'),
    table([['No. order',o=>o.no],['Masuk',o=>dt(o.created)],['Customer',o=>o.customer],['Toko',o=>o.store],['Sumber',o=>o.source],['Layanan',o=>svcTag(o.service)],['Meter',o=>num(o.meter)],['Nilai',o=>money(o.total)],['Dibayar',o=>o.paid>=o.total?h('span',{class:'tag ok'},'Lunas'):money(o.paid)],['Status',o=>stTag(o)]],orders.slice().reverse().slice(0,200),'Belum ada order pada rentang ini.')),
   card(h('h2',{},'Pemakaian bahan'),barList(skus.map(x=>({name:x.name,value:x.total,note:share(x['Produksi (bagus)'],x.total)+' jadi produk'})),{format:v=>num(v),empty:'Belum ada pemakaian bahan baku pada rentang ini'}),
    table([['SKU',x=>h('span',{},h('b',{},x.name),h('br'),h('span',{class:'small muted'},x.sku))],...USE_COLS.map(c=>[c,x=>x[c]?num(x[c])+' '+unitName(x.unit):'-']),['Total',x=>h('b',{},num(x.total)+' '+unitName(x.unit))]],skus,'Belum ada pemakaian.'),
    h('p',{class:'small muted'},'Internal usage = cek nozzle, test print QC, test film baru, margin cetak dan akhir roll, serta tinta/powder per meter. Order DTF Pro belum memotong PET film di SDPHUB selama masa peralihan.')),
   card(h('h2',{},'Reject'),table([['Waktu',x=>dt(x.at)],['Order',x=>x.order],['Toko',x=>x.store],['Meter',x=>num(x.meter)+' m'],['Keterangan',x=>x.reason]],rejects,'Tidak ada reject pada rentang ini.')),
   adjust?card(h('div',{class:'row'},h('h2',{},'Adjustment stok dan selisih hitung'),h('span',{class:'tag'},adjust.length+' baris')),h('p',{class:'small muted'},'Koreksi stok dari Adjustment, Cycle Count, dan opname. Tidak dihitung sebagai pemakaian bahan.'),
    table([['SKU',x=>h('span',{},h('b',{},x.name),h('br'),h('span',{class:'small muted'},x.sku))],['Tambah',x=>x.plus?'+'+num(x.plus)+' '+unitName(x.unit):'-'],['Kurang',x=>x.minus?'-'+num(x.minus)+' '+unitName(x.unit):'-'],['Bersih',x=>h('b',{},(x.net>0?'+':'')+num(x.net)+' '+unitName(x.unit))]],adjBySku,'Tidak ada adjustment.'),
    table([['Waktu',x=>dt(x.at)],['No',x=>x.no||'-'],['Jenis',x=>x.type],['SKU',x=>x.name],['Roll',x=>x.lot||'-'],['Jumlah',x=>(x.qty>0?'+':'')+num(x.qty)+' '+unitName(x.unit)],['Keterangan',x=>x.note||'-'],['Oleh',x=>x.by||'-']],adjust.slice().reverse(),'Tidak ada adjustment pada rentang ini.')):null,
   maint?card(h('div',{class:'row'},h('h2',{},'Maintenance mesin (downtime)'),h('span',{class:'tag '+(maint.length?'warn':'ok')},maint.length+' kejadian · '+mtDur(sumOf(maint,x=>x.lost))+' jam produksi hilang')),
    h('p',{class:'small muted'},'Lama berhenti = jam dinding sejak Mulai sampai Selesai maintenance. Jam produksi hilang = bagian yang jatuh di jam produksi efektif. Maintenance yang masih berjalan dihitung sampai sekarang.'),
    maint.length?[table([['Mesin',x=>h('b',{},x.name)],['Kejadian',x=>num(x.count)],['Lama berhenti',x=>mtDur(x.minutes)],['Jam produksi hilang',x=>mtDur(x.lost)],['PET film test',x=>x.film?num(x.film)+' cm':'-'],['Cetakan gagal',x=>x.reject?num(x.reject)+' cm':'-']],mtMachines),
     h('h3',{class:'mt'},'Penyebab terbanyak'),barList(mtCauses.map(x=>({name:x.name,value:x.minutes,note:x.count+' kali · jam produksi hilang '+mtDur(x.lost)})),{format:v=>mtDur(v)+' berhenti',empty:'Belum ada durasi tercatat'}),
     table([['No',x=>x.no],['Mulai',x=>dt(x.start)],['Selesai',x=>x.end?dt(x.end):h('span',{class:'tag bad'},'Masih berjalan')],['Mesin',x=>MACHINES[x.machine]?.n||x.machine],['Penyebab',x=>x.cause+(x.note?' · '+x.note:'')],['Tindakan',x=>x.action||'-'],['Lama',x=>mtDur(x.minutes)],['Jam produksi hilang',x=>mtDur(x.lost)],['PET film',x=>[x.filmCm?num(x.filmCm)+' cm test':'',x.rejectCm?num(x.rejectCm)+' cm reject':''].filter(Boolean).join(', ')||'-'],['Oleh',x=>x.by+(x.endBy&&x.endBy!==x.by?' / '+x.endBy:'')]],maint.slice().reverse())]:h('p',{class:'muted'},'Tidak ada maintenance pada rentang ini.')):null,
   loss.length?card(h('h2',{},'Loss sales'),table([['Waktu',x=>dt(x.at)],['Order',x=>x.order],['Alasan',x=>x.reason],['Nilai',x=>money(x.value)]],loss)):null]};}
function repDownload(D,calc){const s=rep.svc==='all'?'Semua layanan':rep.svc==='dtf'?'DTF':'Sublim',t=rep.store==='all'?'Semua toko':'Toko '+rep.store;
 const daily2=daily.data&&daily.key===dailyKey()?recapOf(daily.data).filter(x=>rep.svc==='all'||x.service===rep.svc):null;
 downloadSheets('Tigalapan-Grafika-report-'+D.from+'_'+D.to+'.csv',['Tigalapan Grafika Print Hub - Report','Periode '+D.from+' s/d '+D.to+' · '+s+' · '+t],[
  ...(calc?[['Ringkasan',['Ukuran','Nilai'],[['Order masuk',calc.created.length],['Meter dipesan',Math.round(sumOf(calc.created,o=>o.meter)*100)/100],['Nilai order (Rp)',sumOf(calc.created,o=>o.total)],['Pembayaran diterima (Rp)',sumOf(calc.pays,p=>p.amount)],['Meter selesai produksi',Math.round(sumOf(calc.done,o=>o.meter)*100)/100],['Reject (m)',Math.round(sumOf(calc.rejects,x=>x.meter)*10)/10],['Loss sales (Rp)',sumOf(calc.loss,l=>l.value)]]],
   ['Per '+(D.from===D.to?'jam':'hari'),['Waktu','Nilai order (Rp)','Pembayaran (Rp)','DTF selesai (m)','Sublim selesai (m)'],calc.rows.map(x=>[x.key,x.value,x.paid,x.dtf,x.sub])],
   ['Daftar order',['No. order','Tanggal masuk','Tanggal selesai','Customer','Toko','Sumber','Layanan','Jenis','Meter','Nilai (Rp)','Dibayar (Rp)','Status'],D.orders.filter(o=>(rep.svc==='all'||o.service===rep.svc)&&(rep.store==='all'||o.store===rep.store)).map(o=>[o.no,o.day,o.doneDay||'',o.customer,o.store,o.source,o.service==='dtf'?'DTF':'Sublim',o.type,o.meter,o.total,o.paid,(STATUS[o.status]||[o.status])[0]])],
   ['Pembayaran',['Tanggal','Order','Toko','Sumber','Jumlah (Rp)'],calc.pays.map(p=>[p.day,p.order,p.store,p.source,p.amount])],
   ['Pemakaian bahan',['SKU','Nama','Satuan',...USE_COLS,'Total'],calc.skus.map(x=>[x.sku,x.name,x.unit,...USE_COLS.map(c=>x[c]),x.total])],
   ['Reject',['Tanggal','Order','Toko','Meter','Keterangan'],calc.rejects.map(x=>[x.day,x.order,x.store,x.meter,x.reason])],
   ['Adjustment stok dan selisih hitung',['Tanggal','No','Jenis','SKU','Nama','Roll','Jumlah','Satuan','Keterangan','Oleh'],calc.adjust.map(x=>[x.day,x.no||'',x.type,x.sku,x.name,x.lot||'',x.qty,x.unit,x.note||'',x.by||''])],
   ['Maintenance mesin per mesin',['Mesin','Kejadian','Lama berhenti (menit)','Jam produksi hilang (menit)','PET film test (cm)','Cetakan gagal (cm)'],calc.mtMachines.map(x=>[x.name,x.count,x.minutes,x.lost,x.film,x.reject])],
   ['Maintenance mesin per penyebab',['Penyebab','Kejadian','Lama berhenti (menit)','Jam produksi hilang (menit)'],calc.mtCauses.map(x=>[x.name,x.count,x.minutes,x.lost])],
   ['Maintenance mesin',['No','Tanggal','Mulai','Selesai','Mesin','Penyebab','Keterangan','Tindakan','Lama (menit)','Jam produksi hilang (menit)','PET film test (cm)','Cetakan gagal (cm)','Order','Oleh','Diselesaikan'],calc.maint.map(x=>[x.no,x.day,dt(x.start),x.end?dt(x.end):'Masih berjalan',MACHINES[x.machine]?.n||x.machine,x.cause,x.note,x.action,x.minutes,x.lost,x.filmCm,x.rejectCm,x.order||'',x.by,x.endBy||''])],
   ['Loss sales',['Tanggal','Order','Alasan','Nilai (Rp)'],calc.loss.map(x=>[x.day,x.order,x.reason,x.value])]]:[]),
  ...(daily2?[['Produksi per customer',['Customer','Jumlah order','Total meter','No. order'],byCustomer(daily2).map(c=>[c.customer,c.orders.length,c.meter,c.orders.join(', ')])],
   ['Produksi per order (shift)',['Tanggal','Shift','Layanan','No. order','Customer','Meter','Hasil QC','Reject (m)'],daily2.map(x=>[x.day||daily.from,x.shift,x.service==='dtf'?'DTF':'Sublim',x.order_no,x.customer,x.meter,RESULT[x.result][0],x.rejectM||0])]]:[])]);}
/** Bagian produksi per shift dan QC pagi (dulu menu Laporan Harian). */
function prodSection(){if(!(S.api>=9))return card(h('p',{},'Laporan produksi per shift aktif setelah Code.gs diperbarui.'));
 const len=daysOf(rep.from,rep.to).length;if(len>31)return card(h('h2',{},'Produksi per shift dan QC pagi'),h('p',{class:'muted'},'Pilih rentang sampai 31 hari untuk melihat rincian per shift dan QC pagi.'));
 daily.from=rep.from;daily.to=S.api>=11?rep.to:rep.from;if(daily.key!==dailyKey()&&!daily.loading)loadDaily();
 const raw=daily.data;if(daily.loading||!raw)return daily.error?card(h('p',{class:'err',role:'alert'},daily.error),h('button',{class:'pri',onclick:()=>{daily.key='';render();}},'Coba Lagi')):spinner('Mengambil laporan produksi…');
 const keep=x=>rep.svc==='all'||x.service===rep.svc,d={...raw,items:recapOf(raw).filter(keep),checks:raw.checks.filter(keep),submissions:raw.submissions.filter(keep)};
 const single=daily.from===daily.to;
 return[h('h2',{class:'mt'},'Produksi per shift dan QC pagi'),h('p',{class:'small muted'},'Terisi otomatis dari produksi dan QC: order selesai, customer, dan meter per shift. Tombol Salin untuk WA tetap ada.'+(rep.store!=='all'?' Filter toko tidak berlaku di bagian ini.':'')),
  single?[dayTotal(d),d.morning.length?d.morning.map(r=>morningCard(r,d.date)):card(h('p',{class:'muted'},'Belum ada laporan QC pagi pada tanggal ini.')),
   ['dtf','sub'].filter(svc=>keep({service:svc})&&(svc==='dtf'||d.items.some(x=>x.service===svc)||d.submissions.some(x=>x.service===svc))).map(svc=>[1,2].map(shift=>shiftCard(d,svc,shift)))]:rangeView(d)];}
V.laporan=()=>{const full=repFull(),prod=repProd();if(!rep.from)rep.from=rep.to=S.today;
 const head=h('div',{},h('h1',{},'Report'),h('p',{class:'muted'},'Satu tempat untuk melihat apa yang terjadi: order, nilai, pembayaran, produksi per shift, reject, dan pemakaian bahan. Untuk target dan KPI buka Analysis.'));
 const canRange=full||S.api>=11;
 if(full&&!(S.api>=30))return[head,card(h('p',{},'Report baru aktif setelah Code.gs diperbarui (versi 30).')),prod?prodSection():null];
 if(full&&rep.key!==repKey())loadReport();
 const pick=(k,label)=>h('input',{type:'date',value:rep[k],max:S.today,'aria-label':label,style:'width:auto',onchange:e=>{if(!e.target.value)return;rep[k]=e.target.value;if(!canRange||rep.to<rep.from)rep[k==='from'?'to':'from']=e.target.value;render();}});
 const set=(a,b)=>{rep.from=a;rep.to=b;render();},t=S.today,m1=t.slice(0,8)+'01',pm=new Date(Date.UTC(+t.slice(0,4),+t.slice(5,7)-2,1)).toISOString().slice(0,10);
 const presets=[['Hari ini',t,t],['Kemarin',ymdAdd(t,-1),ymdAdd(t,-1)],['7 hari',ymdAdd(t,-6),t],['Bulan ini',m1,t],['Bulan lalu',pm,ymdAdd(m1,-1)]].filter(x=>canRange||x[1]===x[2]);
 const D=full?rep.data:null,stores=D?[...new Set(D.orders.map(o=>o.store))].filter(x=>x&&x!=='-').sort():[];
 if(rep.store!=='all'&&D&&!stores.includes(rep.store))rep.store='all';
 const calc=D&&!rep.loading?repView(D):null;
 const sel=(v,opts,on,label)=>h('select',{style:'width:auto','aria-label':label,onchange:e=>on(e.target.value)},opts.map(([k,n])=>h('option',{value:k,selected:k===v},n)));
 const bar=h('div',{class:'filters noprint'},
  h('div',{class:'row'},h('div',{class:'tabs seg'},presets.map(([n,a,b])=>h('button',{'aria-pressed':String(rep.from===a&&rep.to===b),onclick:()=>set(a,b)},n))),
   h('span',{},'Dari'),pick('from','Dari tanggal'),canRange?[h('span',{},'sampai'),pick('to','Sampai tanggal')]:null),
  h('div',{class:'row'},sel(rep.svc,[['all','Semua layanan'],['dtf','DTF'],['sub','Sublim']],v=>{rep.svc=v;render();},'Layanan'),
   full?sel(rep.store,[['all','Semua toko'],...stores.map(x=>[x,x])],v=>{rep.store=v;render();},'Toko'):null,
   h('button',{onclick:()=>{rep.key='';daily.key='';render();}},icon('refresh'),'Muat ulang'),
   h('button',{class:'pri',onclick:()=>repDownload(D||{from:rep.from,to:rep.to,orders:[]},calc)},'Unduh Excel (CSV)'),h('button',{onclick:()=>print()},'Cetak / PDF')));
 const title=h('h2',{class:'mt'},rep.from===rep.to?longDate(rep.from):longDate(rep.from)+' sampai '+longDate(rep.to));
 const body=!full?null:rep.loading?spinner('Menyusun report…'):rep.error?card(h('p',{class:'err',role:'alert'},rep.error),h('button',{class:'pri',onclick:()=>{rep.key='';render();}},'Coba Lagi')):calc?calc.view:null;
 return[head,bar,title,body,prod?prodSection():null,full&&S.api>=17?filmReportView():null];};
// Menu Laporan Harian sudah digabung: tautan lama #harian membuka Report.
V.harian=()=>V.laporan();


V.loss=()=>[h('h1',{},'Loss sales dan Log QC (FRM-OPR-005)'),card(table([['Waktu',l=>dt(l.at)],['Order',l=>l.id],['Jenis',l=>l.type],['Alasan',l=>l.reason],['Nilai',l=>l.type==='Reject'?'-':money(l.value)],['Dihitung',l=>l.type==='Reject'?'Mutu':l.count?'Ya':'Tidak']],S.loss,'Belum ada catatan.'))];

/** Target dan bobot KPI (rencana KPI SDP). Revenue dan output diisi per bulan; kosong = belum diatur (output kosong = 70% kapasitas). */
const KPI_FORM=[['revenue','Revenue','Rp per bulan','Naik'],['outDtf','Output cetak DTF','meter per bulan','Naik'],['outSub','Output cetak Sublim','meter per bulan','Naik'],['waste','Material waste rate','%','Turun'],['reject','Internal reject rate','%','Turun'],['otd','On-Time Delivery (OTD)','%','Naik'],['complaint','Complaint / retur rate','%','Turun'],['accuracy','Stock Accuracy','%','Naik']];
function kpiSettings(){if(!(S.api>=30)||!S.kpi)return null;const inp={},total=h('b',{});
 const sum=()=>{const v=KPI_FORM.reduce((a,[k])=>a+(Number(inp[k].w.value)||0),0);total.textContent=num(v)+'%';total.className=v===100?'up':'down';};
 const rows=KPI_FORM.map(([k,n,unit,dir])=>{inp[k]={t:h('input',{type:'number',min:0,step:'any',value:S.kpi[k]?.target??'',placeholder:k.startsWith('out')?'Kosong = 70% kapasitas':'Belum diatur','aria-label':'Target '+n}),w:h('input',{type:'number',min:0,max:100,step:'any',value:S.kpi[k]?.weight??0,'aria-label':'Bobot '+n,oninput:sum})};return{k,n,unit,dir};});
 sum();
 return card(h('h2',{},'Target dan bobot KPI'),h('p',{class:'small muted'},'Dipakai di Analysis untuk status hijau/merah dan skor berbobot. Revenue dan output diisi target per bulan (26 hari kerja); Analysis menyesuaikan dengan hari kerja periode yang dipilih. Bobot usulan 20/15/10/15/15/10/5/10 sampai bobot final ditetapkan.'),
  h('div',{class:'tw'},h('table',{class:'rt kset'},h('thead',{},h('tr',{},['KPI','Arah','Target','Satuan','Bobot (%)'].map(x=>h('th',{},x)))),h('tbody',{},rows.map(r=>h('tr',{},h('td',{},r.n),h('td',{},r.dir),h('td',{},inp[r.k].t),h('td',{class:'small muted'},r.unit),h('td',{},inp[r.k].w)))))),
  h('div',{class:'row mt'},h('span',{},'Total bobot: '),total,h('button',{class:'pri',onclick:ev=>act(ev,()=>api('PUT','/api/admin/settings',{kpi:Object.fromEntries(KPI_FORM.map(([k])=>[k,{target:inp[k].t.value===''?null:Number(inp[k].t.value),weight:Number(inp[k].w.value)||0}]))}),'Target dan bobot KPI tersimpan.')},'Simpan KPI')));}
V.atur=()=>{const cap=S.api>=3,keys=['priceDtf','priceSub120','priceSub160','priceSub180',...(hasDtfMode()?['normDtf1','normDtf2']:['normDtf']),'normSubPrint','normPress',...(cap?['capPct','holdMin','finDtf','finSub']:[]),...(S.api>=24?['cureDtf']:[]),...(S.api>=15?['filmGapCm','filmNameCm']:[]),...(S.api>=17?['filmNozzleCm','filmQcCm','filmNewCm','filmEndCm']:[])],inputs={},f=(k,t)=>lab(t,inputs[k]=h('input',{id:'s-'+k,type:'number',value:S.settings[k]??'',placeholder:'Belum diatur'}));
 const blocks=h('input',{id:'s-blocks',value:S.workBlocks??''}),shift2=h('input',{id:'s-shift2',type:'time',value:S.shift2Start??''});
 return[h('h1',{},'Pengaturan'),card(h('h2',{},'Harga per meter (Rp)'),h('div',{class:'f'},f('priceDtf','DTF maklon'),WIDTHS.map(([k,t])=>f(k,'Sublim, '+t.toLowerCase()))),h('h2',{class:'mt'},'Norma waktu (detik per meter)'),h('div',{class:'f'},hasDtfMode()?[f('normDtf1','DTF Setting 1'),f('normDtf2','DTF Setting 2')]:f('normDtf','DTF'),f('normSubPrint','Print sublim'),f('normPress','Press')),
  cap?[h('h2',{class:'mt'},'Kapasitas dan SLA'),h('div',{class:'f'},lab('Jam produksi efektif (WITA)',blocks),S.api>=9?lab('Mulai shift 2 (WITA)',shift2):null,f('capPct','Kapasitas yang dijual (%)'),f('holdMin','Tahan bahan order belum lunas (menit)'),S.api>=24?f('cureDtf','Lama curing DTF setelah cetak (menit)'):null,f('finDtf',S.api>=24?'Estimasi QC dan kemas DTF (menit)':'Estimasi finishing DTF (menit)'),f('finSub','Estimasi finishing sublim (menit)'))]:null,
  S.api>=15?[h('h2',{class:'mt'},'Margin PET film DTF (cm)'),h('div',{class:'f'},f('filmGapCm','Spasi antar file, per file'),f('filmNameCm','Ruang nama customer, per order')),h('p',{class:'small muted'},'Film terpakai = meter order + (jumlah file x spasi + nama customer) / 100. Contoh 1 m dengan 3 file: 1 + (3 x 2 + 2) / 100 = 1,08 m. Isi 0 bila tidak dipakai. Angka ini dipakai di jadwal kapasitas dan rekomendasi roll agar sama dengan SO PET film.')]:null,
  S.api>=17?[h('h2',{class:'mt'},'Potongan PET film harian (cm)'),h('div',{class:'f'},f('filmNozzleCm','Cek nozzle, per kali'),f('filmQcCm','Test print QC'),f('filmNewCm','Test PET film baru'),f('filmEndCm','Margin akhir roll')),h('p',{class:'small muted'},'Bawaan 20, 10, 45, dan 45 cm. Tombol di Production Board memotong angka ini dari roll terpasang; operator tetap bisa mengisi cm aktual.')]:null,
  h('div',{class:'mt'},h('button',{class:'pri',onclick:ev=>act(ev,()=>api('PUT','/api/admin/settings',{...Object.fromEntries(keys.map(k=>[k,inputs[k].value===''?null:Number(inputs[k].value)])),...(cap?{work_blocks:blocks.value.trim()}:{}),...(S.api>=9&&shift2.value?{shift2_start:shift2.value}:{})}),'Pengaturan tersimpan. Harga baru berlaku untuk order baru.')},'Simpan')),
  h('p',{class:'small muted'},'DTF: 240 detik = 4 menit, 480 detik = 8 menit per meter. Setting yang dipakai dipilih tiap hari di menu QC. Jam efektif 09:00-12:00 dan 13:00-21:30 menghasilkan 172,5 m (4 menit) atau 86,3 m (8 menit) per hari sebelum batas jual. Angka finishing masih estimasi sampai norma finishing dibuat. Norma print sublim (180 detik) dan press (120 detik) per meter adalah estimasi umum sampai diukur; isi angka aktual di atas bila sudah ada.')),kpiSettings()];};

V.masuk=()=>{const code=h('input',{id:'u',autocomplete:'username',autocapitalize:'characters'}),pass=h('input',{id:'p',type:'password',autocomplete:'current-password'}),err=h('div',{class:'err',role:'alert'}),go=h('button',{class:'pri big',type:'submit'},'Masuk');
 const form=h('form',{class:'f',onsubmit:async e=>{e.preventDefault();err.replaceChildren();go.disabled=true;go.classList.add('wait');
  try{await api('POST','/api/auth/login',{username:code.value,password:pass.value});}
  catch(x){go.disabled=false;go.classList.remove('wait');err.replaceChildren(h('p',{},x.message),x.network?h('button',{type:'button',onclick:()=>form.requestSubmit()},'Coba Lagi'):'');return;}
  me=null;if(await connect())goto(me.must_change?'akun':home());}},lab('Kode pengguna',code),lab('Password',eye(pass)),h('div',{},go));
 return[h('div',{class:'login'},h('div',{class:'card'},h('img',{class:'brand on-light',src:'/logo-light.png',alt:'Tigalapan Grafika Print Hub',width:640,height:216}),h('img',{class:'brand on-dark',src:'/logo-dark.png',alt:'Tigalapan Grafika Print Hub',width:640,height:216}),h('h1',{},'Masuk Tigalapan Grafika'),h('p',{class:'muted'},'Aplikasi internal Tigalapan Grafika: DTF dan Sublim.'),form,err))];};

V.akun=()=>{const old=h('input',{id:'old',type:'password',autocomplete:'current-password'}),n1=h('input',{id:'n1',type:'password',autocomplete:'new-password'}),n2=h('input',{id:'n2',type:'password',autocomplete:'new-password'});
 return[h('h1',{},'Akun saya'),card(h('p',{},me.code+' · '+nameOf(me)+' · '+ROLES[me.role]),me.must_change?h('p',{},h('span',{class:'tag warn'},'Password awal wajib diganti sebelum memakai aplikasi')):null),
 h('div',{class:'card login'},h('h2',{},'Ganti password'),h('div',{class:'f'},lab('Password sekarang',eye(old)),lab('Password baru (minimal 10 karakter, huruf dan angka)',eye(n1)),lab('Ulangi password baru',eye(n2)),h('div',{},h('button',{class:'pri',onclick:async()=>{if(n1.value!==n2.value)return toast('Ulangan password tidak sama.');try{await api('POST','/api/auth/change-password',{current_password:old.value,new_password:n1.value});}catch(e){return oops(e);}me=null;S=null;setToken('');if(await connect()){goto('masuk');toast('Password diganti. Silakan masuk dengan password baru.');}}},'Simpan'))))];};

V.pengguna=()=>{const code=h('input',{id:'nu-code'}),name=h('input',{id:'nu-name'}),r=sel('Peran',Object.entries(ROLES),{id:'nu-role'}),store=h('input',{id:'nu-store',placeholder:'khusus Store Head'}),pw=h('input',{id:'nu-pass',type:'password',autocomplete:'new-password'}),reset=h('input',{type:'password','aria-label':'Password reset',placeholder:'Password sementara untuk reset',autocomplete:'new-password',style:'max-width:280px'});r.value='cs';
 const patch=(u,body,msg)=>ev=>act(ev,()=>api('PATCH','/api/admin/users/'+u.id,body()),msg);
 return[h('h1',{},'Pengguna'),card(h('h2',{},'Tambah pengguna'),h('div',{class:'f'},lab('Kode pengguna',code),lab('Nama',name),lab('Peran',r),lab('Toko',store),lab('Password awal (min 10, huruf dan angka)',eye(pw))),h('div',{class:'mt'},h('button',{class:'pri',onclick:ev=>act(ev,()=>api('POST','/api/admin/users',{code:code.value,name:name.value,role:r.value,store:store.value||undefined,password:pw.value}),'Akun dibuat. Password awal wajib diganti saat login pertama.')},'Buat akun'))),
 card(h('div',{class:'row'},eye(reset)),table([['Kode',u=>u.code],['Nama',nameOf],['Peran',u=>ROLES[u.role]+(u.store?' · '+u.store:'')],['Status',u=>h('span',{class:'tag '+(u.active?'ok':'bad')},u.active?'Aktif':'Nonaktif')],['Aksi',u=>u.code===me.code?h('span',{class:'muted small'},'Akun Anda'):h('div',{class:'row'},h('button',{onclick:patch(u,()=>({active:!u.active}),'Status akun diubah, sesi dicabut.')},u.active?'Nonaktifkan':'Aktifkan'),h('button',{onclick:patch(u,()=>({new_password:reset.value}),'Password direset, sesi dicabut.')},'Reset password'),h('button',{onclick:ev=>{const nama=prompt('Nama pengguna',nameOf(u));if(nama)patch(u,()=>({name:nama}),'Nama diubah, sesi dicabut.')(ev);}},'Ubah nama'),sel('Peran '+u.code,Object.entries(ROLES),{style:'width:auto',value:u.role,onchange:ev=>patch(u,()=>({role:ev.target.value}),'Peran diubah, sesi dicabut.')(null)}),h('button',{class:'d',onclick:del('/api/manage/users/'+u.id,'Hapus akun '+u.code+'?','Akun dihapus.')},'Hapus'))]],S.users))];};

V.akses=()=>[h('h1',{},'Hak akses'),h('p',{class:'muted'},'Centang menu yang boleh dibuka tiap peran. Master Akun selalu memegang semua menu. Mencabut menu juga mencabut tindakannya. Membuka menu tidak memberi hak tindakan baru: pembayaran dicatat CS dan Store Head; cek file dan produksi oleh Operator dan SPV; QC oleh Operator, QC, atau SPV; persetujuan QC pagi oleh SPV.'),
 card(table([['Menu',k=>GRANT_LABEL[k]||PAGES[k]],...STAFF_ROLES.map(r=>[ROLES[r],k=>h('input',{type:'checkbox','aria-label':PAGES[k]+' untuk '+ROLES[r],checked:S.access[r].includes(k),onchange:e=>{const on=e.target.checked,next=on?[...S.access[r],k]:S.access[r].filter(x=>x!==k);if(!next.length){e.target.checked=true;return toast('Setiap peran butuh minimal satu menu.');}act(null,()=>api('PUT','/api/admin/access',{role:r,pages:next}),'Hak akses '+ROLES[r]+' diperbarui.');}})])],GRANTABLE),h('div',{class:'mt'},h('button',{onclick:ev=>act(ev,()=>api('DELETE','/api/admin/access'),'Hak akses kembali ke bawaan.')},'Kembalikan bawaan')))];

let shownPage='';
function render(){
 if(broken)return showFail();
 const parts=location.hash.slice(1).split('/'),ok=allowed();let p=parts[0];
 if(p==='lacak'&&parts[1])trackArg=parts[1];
 if(p==='harian')p='laporan';
 if(!ok.includes(p))p=home();
 const out=async()=>{try{await api('POST','/api/auth/logout',{});}catch(e){}me=null;S=null;setToken('');if(await connect()){goto('masuk');toast('Anda sudah keluar.');}};
 document.getElementById('who').replaceChildren(...(me?[h('div',{class:'id'},h('span',{class:'avatar'},icon('user')),h('div',{},h('b',{},nameOf(me)),h('span',{},ROLES[me.role]+' · '+me.code)),themeBtn()),h('div',{class:'acts'},S?h('button',{onclick:ev=>act(ev,async()=>{},'Data dimuat ulang.')},icon('refresh'),'Muat ulang'):null,h('button',{onclick:out},icon('logout'),'Keluar'))]
  :[h('div',{class:'id'},h('span',{class:'avatar'},icon('user')),h('div',{},h('b',{},'Belum masuk')),themeBtn()),h('div',{class:'acts'},h('a',{class:'btn',href:'#masuk'},icon('login'),'Masuk'))]));
 document.getElementById('menu').replaceChildren(...GROUPS.flatMap(([title,keys])=>{const ks=keys.filter(k=>ok.includes(k));return ks.length?[h('span',{class:'grp'},title),...ks.map(k=>h('a',{href:'#'+k,'aria-current':k===p?'page':null},icon(PAGE_ICON[k]),PAGES[k]))]:[];}));
 if(p!==shownPage){shownPage=p;const nav=document.getElementById('menu'),on=nav.querySelector('[aria-current]');if(on){const n=nav.getBoundingClientRect(),r=on.getBoundingClientRect();if(r.top<n.top||r.bottom>n.bottom)nav.scrollTop+=r.top-n.top-n.height/2;if(r.left<n.left||r.right>n.right)nav.scrollLeft+=r.left-n.left-12;}}
 try{const made=S&&(p==='cs'||p==='toko')&&S.orders.find(o=>o.dbId===newOrder);
  const top=[S&&SHEETS&&!(S.api>=API_LATEST)?h('div',{class:'card notice',role:'alert'},h('b',{},'Server spreadsheet belum diperbarui (versi '+(S.api||'?')+', terbaru '+API_LATEST+'). '),'Tempel Code.gs terbaru di Apps Script, jalankan setup(), lalu Deploy > Manage deployments > Edit > New version. Sebelum itu sebagian fitur terbaru belum aktif.'):null,
   made?h('div',{class:'card notice ok'},h('div',{class:'row'},h('h2',{},'Order '+made.id+' tersimpan'),h('button',{onclick:()=>{newOrder=null;render();}},'Tutup')),h('p',{},'Kirim nomor resi ini ke customer untuk melacak order.'),resiBox(made)):null];
  document.getElementById('view').replaceChildren(...[top,V[p]()].flat(Infinity).filter(Boolean));}
 catch(e){console.error(e);document.getElementById('view').replaceChildren(card(h('p',{},'Halaman gagal ditampilkan: '+e.message)));}
}
addEventListener('hashchange',render);
// Mode spreadsheet: file diambil lewat API (setelah cek hak akses), lalu disimpan sebagai unduhan.
document.addEventListener('click',async e=>{const a=e.target.closest&&e.target.closest('a[href^="/api/files/"]');if(!SHEETS||!a)return;e.preventDefault();
 try{const href=a.getAttribute('href'),f=await api('GET',href);const pieces=[];if(f.parts){for(let i=0;i<f.parts;i++){const p=await api('GET',href+'/part/'+i);pieces.push(Uint8Array.from(atob(p.data),c=>c.charCodeAt(0)));}}else pieces.push(Uint8Array.from(atob(f.data),c=>c.charCodeAt(0)));const url=URL.createObjectURL(new Blob(pieces,{type:f.content_type}));const link=h('a',{href:url,download:f.file_name});document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);}catch(x){oops(x);}});
// Penyegaran otomatis hanya di halaman pantauan, agar isian formulir tidak hilang.
setInterval(()=>{if(S&&!broken&&!document.hidden&&['#dashboard','#toko','#papan'].includes(location.hash))load(true).then(render).catch(e=>netBar('Data belum diperbarui. '+e.message));},30000);
// Antrian Produksi: hitungan berjalan tiap detik; data server diambil ulang tiap 30 detik tanpa menghapus isian formulir.
setInterval(()=>{if(S&&!broken&&!document.hidden&&location.hash==='#produksi')ticker.forEach(f=>f());},1000);
setInterval(()=>{if(S&&!broken&&!document.hidden&&location.hash==='#produksi')load(true).then(paintLive).catch(e=>netBar('Data belum diperbarui. '+e.message));},30000);
connect();
