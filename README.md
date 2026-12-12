# Voost X

**HackStage 2026 · Voost Vision · Responsabil de proiect Alex**

O persoană fără telefon poate cere ajutor printr-un X făcut cu antebrațele. Voost X îi arată operatorului unde să privească. Operatorul verifică gestul și contextul. Prototipul funcționează local, fără identificare, evaluare medicală sau intervenție automată.

## Demonstrație rapidă pentru jurați · X din imagine

**[Deschide Voost X pe telefon sau laptop](https://x.voostvision.ro/)** · Funcționează direct în browser, fără instalare sau cont. [Adresă de rezervă](https://voost-x-demo.voostvision.ro/).

1. Apasă **Pornește camera** și permite accesul. Așteaptă să apară imaginea și starea **Activ**. Poți alege și **Video local** pentru un clip cu acordul participanților.
2. Lasă loc deasupra capului. Ridică antebrațele în X, ține gestul cel puțin **1,2 s** și urmărește lupa galbenă.
3. Pe cardul de sub imagine, apasă **Vezi originalul →**. Compară cadrul larg cu fotografia mărită dintr-un moment ulterior, dacă a putut fi confirmată. Verifică dacă antebrațele aparțin aceleiași persoane.
4. Apasă **Închide**, apoi **Oprește**. Pe site, imaginile sunt analizate pe dispozitiv. Arhivarea este dezactivată, iar fotografiile rămân temporar în memoria paginii.

### Pornire opțională pe laptop, cu arhivare locală

Pe laptop, cu **Node.js 22** (testat pe 22.23.2), deschide un terminal în directorul care conține `package.json`.

```sh
node server.js
```

Lasă terminalul deschis și accesează **[http://127.0.0.1:8796/?rapid=1](http://127.0.0.1:8796/?rapid=1)**. Acest flux funcționează fără instalarea MediaPipe și fără descărcarea modelelor. Poți porni serverul și cu `npm start` sau, în PowerShell, cu `npm.cmd start`.

1. Pagina se deschide pe **Cameră**, cu **X rapid din imagine · Experimental** bifat. Camera pornește doar la comandă. Toți cei din cadru trebuie să fie de acord cu proba.
2. **Arhivarea este bifată implicit.** Pentru o probă fără salvare, debifează **Arhivare locală pornită** înainte de pornire și apasă **Pornește fără salvare**. Pentru a păstra proba cu acordul voluntarului, lasă bifa și apasă **Înregistrează proba**. Permite accesul la cameră și așteaptă imaginea și starea **Activ**.
3. Stai cu fața spre cameră. Lasă loc deasupra capului și păstrează în cadru umerii, coatele și mâinile. Pornește cu brațele jos. Încrucișează antebrațele **deasupra capului**, ține X-ul cel puțin **1,2 s**, apoi coboară complet brațele înainte de a repeta.
4. Urmărește **lupa live** cu cerc galben și scor. Dacă apare un card **Alertă vizuală de verificat** sub imagine, apasă **Vezi originalul →**. Compară cadrul larg **Inițial** cu decupajul **Zoom** dintr-un moment ulterior. Urmărește fiecare braț până la umăr.
5. Închide detaliul cu **Închide**. La final apasă **Oprește** sau, dacă vezi **REC**, **Oprește și salvează** și așteaptă **Salvat · complet**.

### Ce arată cele două fotografii

| Pe ecran | Cum se interpretează |
| --- | --- |
| Lupă live | Prima potrivire peste 65/100 poate apărea în lupă înaintea cardului. Cadrul larg rămâne vizibil. |
| **Inițial** | Cardul apare la al treilea cadru distinct consecutiv cu poziție, mărime și formă compatibile, fiecare cu scor **> 65/100**. Seria se întrerupe dacă forma lipsește, scorul coboară la 65 sau mai jos ori trec peste 450 ms între cadre. |
| **Se verifică…** | În cel mult **600 ms** de la cadrul inițial, aplicația caută X-ul în aceeași zonă pe primul cadru ulterior cu pixeli diferiți și aceleași dimensiuni. |
| **Confirmat vizual** | Și decupajul din al doilea moment conține o formă compatibilă cu scor strict peste 65/100. |
| **Neconfirmat** | Scorul este prea mic, forma lipsește sau verificarea a fost întreruptă ori indisponibilă. La **Fără cadru nou** rămâne doar fotografia inițială. |

Marcajele de timp de pe card indică minutele, secundele și milisecundele din sursa video. Cele 600 ms limitează doar a doua verificare. Timpul până la apariția cardului depinde de ritmul cadrelor și de procesare. Cronometrul **REC** pornește separat, la începutul înregistrării.

**Ca operator, verifică** dacă antebrațele aceleiași persoane se intersectează la nivelul capului sau deasupra lui timp de cel puțin 1,2 s. Urmărește durata în direct sau în înregistrare. Cele două fotografii singure sunt insuficiente. Scorul exprimă asemănarea cu forma căutată. Intenția persoanei rămâne de verificat.

**Încearcă și un V, aplauze sau un X la piept.** Dacă apare un card la aceste gesturi, tratează-l ca posibilă confuzie. Repetă X-ul deasupra capului, întâi la 45° față de cameră, apoi din profil. Din lateral, brațele se pot acoperi și gestul poate trece neobservat. Un X din decor sau brațele unor persoane diferite pot produce un card. Dacă detectorul pierde forma în două cadre analizate la rând și apoi o regăsește, același gest poate genera un alt card.

### Ce rămâne pe laptop

Analiza rulează în browser. Aplicația păstrează datele pe laptop, fără transfer către servicii externe.

- Browserul păstrează în memorie cel mult **4 carduri**, fiecare timp de maximum **60 s**. Schimbarea sursei sau debifarea analizei le șterge. Fotografiile, scorurile și verdictul rapid lipsesc din **Semnalări de verificat**, din jurnal și din **Exportă JSON anonim**. Contorul poate rămâne la zero chiar dacă apar carduri.
- Cu arhivarea bifată, serverul local scrie în `~/Documents/VoostX-Tests` jurnalul `session.json` și înregistrarea camerei fără microfon, inclusiv la o probă fără carduri. **Am făcut X** adaugă un marcaj manual în jurnal. Pentru **Video local**, arhiva păstrează fișierul integral, inclusiv sunetul existent. Debifarea ulterioară lasă pe disc ce s-a scris deja.
- Pentru **Video local**, alege un fișier pentru care ai acordul celor filmați și apasă **Pornește**. Ambele surse folosesc doar imaginea, fără estimarea posturii, schelet sau urmărirea mâinilor. La **Oprit** sau **Indisponibil**, bifează din nou **X rapid din imagine · Experimental**. **Demo** deschide o simulare separată.

### Cum se reproduce analiza imaginii

[Detectorul de contururi](pixel-search.js) caută diagonale la mai multe scări, pornind de la 22°, 33°, 45°, 57° și 68° față de orizontala imaginii. Aceste unghiuri descriu liniile din cadru. Unghiul camerei față de participant poate schimba forma vizibilă a X-ului. [Analiza](pixel-alert.js) verifică intersecția, contrastul unei posibile siluete dedesubt și continuitatea între cadre. [Lupa](pixel-lens.js) și [verificarea prin zoom](pixel-zoom.js) lucrează pe imaginea monitorului înainte de filtrul de claritate, cu latura lungă de cel mult 960 px. Aplicația analizează cel mult 15 cadre pe secundă. Cadrele repetate sunt ignorate.

Agenții Codex cu GPT-6.3 Astra au contribuit la analiza imaginii, interfață, teste și documentație. [Clasificatorul AI local](pixel-score.js) calculează scorul din 43 de măsurători ale contururilor, contrastului și continuității brațelor, cu o rețea de 10 neuroni ascunși.

[Generatorul proiectului](train-pixel.mjs) produce 16.384 de imagini sintetice de 96 × 96 px pentru antrenare, jumătate cu gestul căutat. Variază mânecile, înclinarea, acoperirea și lumina. Exemplele fără gest includ aplauze, grilaje și X-uri din decor. Antrenarea folosește exclusiv datele generate în proiect, fără fotografii reale, ponderi preantrenate sau biblioteci externe.

```sh
node train-pixel.mjs --check
node train-pixel.mjs --eval
node --test "test/pixel-*.test.mjs"
```

`--check` repetă antrenarea cu sămânța `0x121226a1`, verifică identitatea ponderilor fără a rescrie fișierul și rulează evaluarea. `--eval` evaluează direct ponderile livrate pe 256 de exemple din fiecare dintre cele 21 de categorii sintetice, cu sămânța `0x121226f7`. Coloana `above65` numără scorurile peste prag. Timpii măsoară evaluarea unei forme propuse. Testele acoperă căutarea, scorul, succesiunea cadrelor, lupa, zoomul și interfața. Rezultatele sintetice nu estimează precizia în mulțimi.

## Varianta clasică · postură și semnalări automate

[Deschide varianta clasică](http://127.0.0.1:8796/) fără `?rapid=1`. Pornește pe **Demo**. Pentru **Cameră** și **Video local**, MediaPipe estimează articulațiile. O semnalare automată cere minimum **6 observații acceptate și 1,2 s** de gest observat. Poți bifa separat **X rapid din imagine · Experimental** pentru a vedea și cardurile. Acestea rămân independente de semnalările automate.

### Instalarea modelelor pentru varianta clasică

În același director, cu Node.js 22.23.2 și npm, oprește întâi serverul rapid cu Ctrl+C dacă rulează. Prima instalare a variantei clasice necesită internet.

```sh
npm ci --ignore-scripts
npm run setup
```

Instalarea de bază pregătește **Lite CPU** și **Mâini live**. Pentru a încerca Heavy sau Full, adaugă înainte de pornire comanda corespunzătoare. Poți instala ambele modele, în două comenzi separate.

```sh
npm run setup:heavy
npm run setup:full
```

Fiecare comandă de instalare a modelelor verifică amprentele SHA-256 din [setup.js](setup.js). Descarcă de la Google doar fișierele lipsă și le verifică înainte de scriere. La o nepotrivire, instalarea se oprește. Păstrează separat fișierul diferit și repetă comanda. Verifică mesajul „SHA-256 verificat” sau „descărcat și verificat” pentru fiecare model ales.

```sh
npm test
node server.js
```

Dacă testele trec și serverul pornește, deschide [aplicația de pe laptop](http://127.0.0.1:8796/). Serverul livrează local modelele și biblioteca WebAssembly și ascultă doar pe interfața locală. Pe telefon, camera necesită o conexiune HTTPS privată cu certificat acceptat de browser. Adresa 127.0.0.1 pe telefon desemnează telefonul însuși.

## DJI Mini 2 pe laptop

Telefonul cu DJI Fly se conectează la telecomanda RC-N1. Receptorul privat primește imaginea prin RTMP și o deschide în browser prin WebRTC. Pe Windows, pornește `node drone-start.mjs`, lasă terminalul deschis și folosește [panoul DJI](http://127.0.0.1:8797/?drone=1). Apasă Enter în terminal după salvarea probei pentru a opri receptorul. Vezi [proba la sol și instalarea](DRONA.md).

## Cum alegi modelul de postură

Pentru **Cameră** sau **Video local**, alege din **Model de postură** înainte să pornești proba. **Demo** folosește reperele animației. **Mod de analiză → Automată** reglează separat rezoluția.

| Opțiune | Când o alegi | Ce încearcă aplicația |
| --- | --- | --- |
| **Automat · laptop** (Auto) | Implicit o persoană în prim-plan. Opțional, două persoane pe laptopul local. | Heavy GPU pentru câte o postură pe zonă, instalat cu `npm run setup:heavy`. |
| **Heavy GPU · grup** | Mai multe persoane în cadru, de exemplu pentru harta de mișcare. | Același fișier Heavy, pentru cel mult 4 posturi. |
| **Lite CPU** | Implicit pe mobil. Util și când GPU nu este disponibil. | Modelul de bază, pentru cel mult 4 posturi. |
| **Full GPU · prim-plan** | O persoană, numai pe laptopul local. | Full din `npm run setup:full`. Analizează o copie oglindită și readuce reperele în orientarea originală. |

Pentru alegerea modelului, aplicația consideră „laptop local” un browser detectat ca nemobil, deschis prin HTTP pe `localhost` sau `127.0.0.1`. În afara acestui context, Full este ascuns, iar Auto folosește Lite. În prim-plan, o a doua persoană poate trece neobservată. **Heavy GPU · grup** și **Lite CPU** caută cel mult patru posturi. La suprapuneri pot rata persoane sau pot atribui un braț altei persoane.

**Verifică starea „Activ” și limita de persoane de lângă selector.** Auto și Heavy de grup pot afișa același nume, „Heavy GPU”. Modurile GPU cer WebGL 2. Pentru Auto pe laptop și Full, aplicația cere un GPU recunoscut și verifică din nou amprenta SHA-256 a modelului primit de browser. Pentru Heavy de grup, verificarea amprentei se face la instalare.

Dacă modelul GPU nu pornește, aplicația afișează motivul și încearcă Lite CPU. Dacă nici Lite nu pornește, verifică instalarea cu `npm run setup`. O eroare GPU în timpul analizei întrerupe proba și selectează Lite pentru repornire. Selectorul este blocat în timpul pregătirii, analizei și pauzei. Pentru a-l schimba, oprește camera, lasă redarea să se încheie sau selectează din nou fișierul.

În **Automat · laptop**, după ce a văzut o persoană bine încadrată, modelul poate rămâne fixat pe o siluetă mică la marginea imaginii. După trei analize consecutive în această situație, aplicația încearcă să reia căutarea, cel mult o dată pe secundă. Poate pierde gestul între timp.

### Prim-plan cu pumnii închiși

Pe laptopul local, alege **Cameră** sau **Video local**, apoi **Automat · laptop**. Dacă marginea de jos taie trunchiul, bifează **Prim-plan cu pumnii închiși** înainte de pornire. Lasă umerii, coatele și pumnii în cadru.

Opțiunea experimentală de încadrare pornește debifată. Se aplică doar cu Heavy activ și imagine în format peisaj. Pose primește o copie extinsă în jos cu o bandă gri de circa 60% din înălțimea imaginii. Aplicația readuce reperele la coordonatele inițiale. Imaginea afișată, înregistrarea și gestul cerut rămân neschimbate.

### Două persoane în prim-plan

În **Automat · laptop**, bifează **Două persoane · stânga și dreapta** înainte de pornire. Această opțiune și **Prim-plan cu pumnii închiși** se exclud reciproc. Așază câte o persoană de fiecare parte a imaginii. Cu Heavy activ, aplicația analizează separat două zone care se suprapun în centru. Atribuie fiecare postură după mijlocul umerilor. Verifică atent brațele la granița dintre zone.

## Cum faci o probă în varianta clasică

1. **Demo**. Apasă „Pornește” și urmărește secvența de un minut. Scena Nord este o zonă fictivă. Detectorul citește reperele colorate din pixelii animației. Poți pune pauză sau relua de la început.
2. **Cameră**. Folosește numai voluntari care și-au dat acordul. Pe laptop alege camera, apasă „Înregistrează proba” și permite accesul. Pentru analiză fără înregistrare debifează arhivarea și apasă „Pornește fără salvare”. Pe telefon apasă „Pornește camera”. Așteaptă să apară imaginea și starea „Activ”. Cuprinde în cadru umerii și ambele brațe. Ține X-ul deasupra capului, coboară brațele, apoi formează X-ul în fața ochilor. În fiecare poziție menține intersecția cel puțin 1,2 s. Încearcă apoi o ridicare în V, aplauze, un X la piept și, în modul de grup, două persoane cu brațe suprapuse. Oprește camera la final.
3. **Video local**. Selectează o probă proprie în format compatibil cu browserul. Apasă „Pornește”. Browserul analizează local fișierul. Pentru măsurători folosește viteza normală, pagina vizibilă și o rulare completă, fără pauze.
4. **Semnalări de verificat**. Deschide o semnalare, verifică poziția brațelor și închide-o ca posibilă confuzie sau după verificare. Acțiunile sunt locale. Exportul JSON anonim conține sursa, starea, durata și evenimentele, fără cadre. Schimbarea sursei ori resetarea șterge lista curentă din interfață, păstrând arhiva de pe disc.

### Pregătirea modelului și REC

- Pe laptopul local, **Automat** și **Full** pregătesc modelul înainte de a cere acces la cameră. Aplicația încearcă o analiză GPU pe o imagine goală. Dacă inițializarea GPU eșuează, pregătește Lite. În această etapă camera nu înregistrează.
- Dacă alegi **Lite** sau **Heavy de grup**, aplicația cere întâi acces la cameră. Cu arhivarea activă, **REC** poate începe înainte de încărcarea modelului. La **Video local**, modelul se pregătește înainte de redare.

**REC** arată că înregistrarea camerei a pornit. Așteaptă primele indicații despre postură înainte să faci gestul. Pentru a compara două probe, păstrează aceeași sursă, rezoluție și încadrare. Notează opțiunea aleasă, modelul activ și frecvența analizelor. Indicatorul GPU de la **Claritate** descrie doar filtrul de afișare.

### La ce rezoluție se analizează X-ul

În **Cameră** și **Video local**, compară **Sursă** sau **Decupaj** cu **Analiză X**. Prima dimensiune arată pixelii disponibili. **Analiză X** arată rezoluția aleasă pentru Pose, fără banda gri opțională. Ambele moduri pornesc de la dimensiunea reală, până la 3840 × 2160 px sau 2160 × 3840 px în portret. O sursă de 1280 × 720 px rămâne la această rezoluție. Un decupaj mai mic nu se mărește pentru analiză.

- **Automată** este opțiunea inițială. Dacă cel puțin 6 din ultimele 8 analize X depășesc 125 ms fiecare, latura lungă coboară la următoarea treaptă mai mică, 1920 sau 1280 px. Fiecare treaptă cere 8 măsurători noi. Schimbarea sursei, modului, încadrării sau orientării imaginii reia dimensionarea.
- **Sursă · max. 4K** păstrează rezoluția inițială chiar dacă analiza încetinește. O intrare mai mare nu garantează detecții mai bune.

Monitorul și copia folosită pentru afișarea degetelor au latura lungă de cel mult 960 px. Schimbarea rezoluției de analiză păstrează pozițiile pe monitor și cronometrul gestului. În jurnal, `analysis_mode`, `analysis_width` și `analysis_height` apar în `settings` și la fiecare semnalare. Dimensiunile sunt `null` până la primul cadru disponibil.

### Cum folosești harta de mișcare

În **Cameră** și **Video local**, **Hartă de mișcare** este bifată inițial sub comenzile video. În **2D**, punctele turcoaz indică mijlocul umerilor în zona analizată. În **Perspectivă**, reperele cu umerii aparent mai lați apar mai jos. Este o aproximație vizuală, fără distanțe în metri. Poți debifa harta în timpul probei.

Un X verde corespunde unui gest aflat în observare, chiar înainte de cele 1,2 s necesare unei semnalări. Cercul indică gestul ales pentru lupă. Lupa arată brațele din același cadru al monitorului, fără filtru sau marcaje. **X stabil între persoane în mișcare** apare când umerii persoanei care face X se deplasează puțin, iar cel puțin doi vecini se mișcă. Acest gest are prioritate în lupă. Pentru a vedea acest caz, alege Heavy de grup sau Lite. Un model limitat la o singură postură nu poate observa vecinii. Orientarea aparentă spre cameră poate departaja gesturi similare. Poți face X și în mișcare sau cu fața ascunsă.

Harta compară umerii cu cei din cadrul anterior și estimează mișcarea din ultimele 320 ms, folosind cel mult 12 eșantioane în memorie. Istoricul mișcării se pierde dacă asocierea devine ambiguă. Când mai multe persoane sar sincron, harta poate interpreta deplasarea lor drept mișcare a camerei și poate focaliza alt X. Suprapunerile și schimbarea poziției pot produce estimări greșite. La pierderea reperelor, pauză, oprire, întrerupere, schimbarea sursei, reîncadrare sau dezactivare, harta se golește și comparația reîncepe. Harta nu identifică persoane, nu evaluează starea medicală și nu schimbă analiza X, semnalările, arhiva sau exportul.

### Cum citești scheletul

**Schelet** este bifat inițial în **Cameră** și **Video local**. Comutatorul este independent de **Mâini live**. Debifează **Mâini live** ca să urmărești doar postura, fără marcajele degetelor. Scheletul folosește reperele Pose din cadrul curent și poate arăta umerii, brațele, trunchiul și picioarele până la glezne. Cercul capului apare numai dacă există repere suficient de clare și compatibile, fără desenarea trăsăturilor feței.

- **Repere clare** apar ca puncte pline și linii turcoaz continue.
- **Repere incerte** apar ca cercuri goale și linii punctate de culoarea chihlimbarului. Un singur capăt incert face întregul segment punctat. Reperele prea slabe sau din afara cadrului lipsesc.

Desenul se șterge când lipsesc posturile, la reîncadrare, în pauză sau la trecerea pe **Original**. Fără o actualizare, expiră după 180 ms.

Pragurile desenului diferă de cele ale detectorului X. La suprapuneri, chiar și o linie continuă poate uni repere atribuite greșit de model. Verifică pe original traseul fiecărui braț până la umăr. Desenul nu validează X-ul, nu modifică semnalările și nu intră în înregistrare, jurnal sau export. Dacă afișarea scheletului eșuează, analiza X poate continua.

### Cum verifici mâinile în timp real

În **Cameră** și **Video local**, opțiunea **Mâini live** este bifată inițial. Ridică o palmă și strânge pumnul fără să formezi un X. Verifică punctele turcoaz de pe degete și etichetele **Palmă deschisă** sau **Pumn**. **Mână** înseamnă că gestul este diferit sau incert. Poți vedea cel mult două mâini, fără atribuire unei persoane. Când se afișează scheletul, **Mâini live** nu redesenează brațele. Cu scheletul oprit, liniile albastre pot lega umărul, cotul și încheietura din aceeași postură.

Scoate mâna din cadru, mută zoomul și comută pe **Original**. Verifică dispariția reperelor vechi. Debifează **Mâini live** pentru a opri urmărirea mâinilor. Reperele mâinilor pot ajuta la verificarea unui posibil X. Ele nu declanșează semnalări automate și nu apar în filmarea salvată, jurnal sau export.

Modelul de mâini primește o copie a zonei analizate, câte un cadru în lucru într-un Web Worker local. Punctele pot întârzia sau lipsi la mișcări rapide, suprapuneri ori procesare lentă. Un rezultat fără mâini șterge imediat marcajele degetelor. Marcajele degetelor expiră după 180 ms. Pentru verificarea separată a unei imagini originale sincronizate, o pereche de mâini poate fi folosită până la 450 ms, fără redesenarea degetelor expirate. Dacă modelul de mâini lipsește sau browserul nu îl poate rula, indicatorul arată **Doar brațe**. Reperele Pose și analiza X continuă. Pentru un model lipsă rulează din nou `npm run setup` și reîncepe proba.

### Cum găsești un X care a trecut neobservat

1. Verifică dacă vezi **REC** și cronometrul deasupra imaginii. Acesta măsoară timpul de la pornirea înregistrării. Lasă pagina vizibilă.
2. Opțional, apasă **Am făcut X** imediat după fiecare gest pentru a marca momentul. Butonul **Oprește și salvează** încheie înregistrarea. Pe ecran apar numărul marcajului și timpul în filmare. Poți marca și când lista „Semnalări de verificat” rămâne goală.
3. Apasă **Oprește și salvează** și așteaptă **Salvat**. Găsește directorul probei după ultimele opt caractere afișate. Deschide filmarea și caută în `session.json` lista `manual_marks`. De exemplu, `{"kind":"x","recording_ms":5300}` indică o apăsare la 5,3 s de la pornirea filmării. Verifică și secundele anterioare apăsării.

Marcajul consemnează momentul raportat manual. Îl poți compara cu semnalările din `events` pentru a analiza proba. Nu stabilește automat dacă detectorul a ratat un X, nu schimbă lista de semnale sau exportul anonim și nu pornește antrenarea vreunui model.

### Cum verifici brațele în mâneci lungi

Pentru o probă individuală, începe la 1×. Lasă loc deasupra mâinilor, păstrează ambii umeri și coatele vizibile și alege un fundal care contrastează cu mânecile. Într-un cadru larg poți bifa **Cadru individual**. La 1× aplicația păstrează înălțimea sursei și limitează lățimea la trei sferturi din înălțime. Mută zona prin atingere sau din miniatură. Numai dreptunghiul verde este analizat. **Reset 1×** revine la cadrul complet. Înregistrarea păstrează întotdeauna cadrul livrat de cameră.

Când în cadru apare o singură postură, debifează **Schelet** și lasă **Mâini live** bifat. Un segment galben de la umăr până la cot poate indica o încheietură neclară. Verifică mesajul de sub imagine și frecvența analizelor. Dacă ai făcut un X pe care monitorul l-a ratat, apasă **Am făcut X** în timpul înregistrării, apoi **Oprește și salvează**.

După un marcaj, aplicația rezumă cadrele analizate în ultimele 10 secunde de înregistrare. Afișează cea mai lungă durată X observată, numărul de cadre cu semnal și, când există, problema întâlnită cel mai des. Fereastra poate cuprinde mai multe încercări și păstrează temporar doar momente și rezultate. Rezumatul nu stabilește cauza exactă a ratării. Marcajul din jurnal rămâne independent.

### Cum citești rezultatul

- **Semnalările automate** cer antebrațe de la aceeași postură, o intersecție la nivelul capului sau deasupra, cel puțin 1,2 s de gest observat și minimum șase observații acceptate. „X în observare” arată că măsurarea a început. Un X menținut poate rămâne pe ecran după semnalare, fără să genereze un eveniment la fiecare cadru.
- **De analizat separat** cuprinde indicii pentru verificare manuală. Apasă butonul galben de lângă ceas pentru a ajunge la cel mai recent indiciu, apoi alege **Vezi originalul**. Verifică dacă ambele brațe aparțin aceleiași persoane. Indiciile rămân în afara arhivei și a exportului. O semnalare automată pentru același gest poate înlocui indiciul.
- Dacă două persoane se suprapun, imaginea tremură ori mânecile au culoarea fundalului, sunt posibile ratări și atribuiri greșite. Un X din decor poate păcăli analiza de contur. Verifică traseul fiecărui braț până la umăr pe imaginea originală. O probă fără semnal nu exclude prezența gestului.

### Cum se verifică un X în prim-plan

În **Cameră** și **Video local**, folosește **Automat · laptop** cu Heavy activ sau **Full GPU · prim-plan**. Detectorul poate verifica separat câte o postură în fiecare zonă a opțiunii **Două persoane · stânga și dreapta**. Confirmarea cere în continuare **cel puțin 1,2 s și 6 observații acceptate**. Timpul neobservat nu se adună.

- **Semnalare automată.** Dacă modelul de postură (Pose) vede clar umerii și măsoară ambele coate și încheieturi, dar unele scoruri sunt prea mici pentru verificarea obișnuită, aplicația verifică și direcția a cel puțin două degete de la fiecare mână. Folosește reperele Pose din același cadru, chiar și cu **Mâini live** oprit. Degetele nu pot înlocui o articulație lipsă.
- **X aproape de încheieturi.** Detectorul verifică direcția pumnilor dacă verificarea obișnuită și cea cu degetele nu acceptă cadrul. Poate semnala automat X-ul chiar dacă ai debifat **Prim-plan cu pumnii închiși** și **Mâini live**. Intersecția trebuie să fie în interiorul ambelor segmente cot–încheietură, de la frunte în sus. Simpla atingere a încheieturilor nu ajunge. Verificarea este disponibilă în prim-plan, inclusiv în zonele separate pentru două persoane. În **Demo**, **Lite CPU** și **Heavy GPU · grup** se aplică regulile obișnuite.
- **Posibil X · verifică mâinile.** Dacă poziția coatelor este incertă, **Mâini live** poate detecta două mâini ridicate. Dacă umerii se văd clar și orientarea mâinilor sugerează un X la nivelul capului sau deasupra, apare doar un indiciu pentru verificare manuală. Pentru un singur astfel de indiciu, butonul galben arată „1 posibil X · verifică”.

Alte indicii pot apărea când direcția palmelor se potrivește cu poziția coatelor sau când contururile mânecilor susțin un X la o singură postură cu umerii, coatele și cel puțin o încheietură vizibile. Aceste verificări cer minimum 1,2 s. **Original** și dezactivarea **Mâini live** suspendă verificările pentru indicii.

## Arhiva probelor de pe laptop

**Arhivarea este pornită implicit** la deschiderea [interfeței localhost](http://localhost:8796/) sau [127.0.0.1](http://127.0.0.1:8796/). Citește informarea de deasupra monitorului înainte de pornire. Folosește numai probe sintetice sau cu acord pentru înregistrare și analiză. Pentru o probă fără salvare debifează „Arhivare locală pornită” înainte de test. Debifarea în timpul probei oprește înregistrarea sau copierea, cu finalizarea scrierilor deja începute. Părțile deja salvate rămân pe disc. Poți continua analiza fără arhivare. Rebifarea se aplică de la următoarea probă. Pe telefon prin HTTPS arhivarea este dezactivată.

Cu arhivarea activă, fiecare probă nouă primește un director cu data UTC și un identificator aleator sub `~/Documents/VoostX-Tests`. Arhiva include doar probe pornite explicit în aplicație. Cardurile rapide și imaginile lor nu se scriu ca fișiere separate. Gestul poate fi vizibil în filmarea arhivată.

- **Demo** salvează doar `session.json`. Pauza și continuarea aparțin aceleiași probe. Reluarea de la început creează o probă separată.
- **Video local** copiază fișierul selectat abia când pornești proba. `original.*` păstrează octeții originali, inclusiv sunetul și eventualele metadate. Pentru o extensie necunoscută se folosește `.bin`. Schimbarea sursei închide proba și lasă copierea să se termine. Debifarea arhivării poate întrerupe copierea.
- **Cameră** salvează fluxul video primit de la dispozitiv de la pornirea **REC**. Browserul îl codifică local în `camera.webm` sau `camera.mp4`, fără microfon, decupaj digital, clarificare sau marcaje. Zoomul dispozitivului schimbă chiar sursa. „Oprește și salvează” încheie proba chiar dacă nu a apărut niciun semnal. Schimbarea sursei sau a camerei, eroarea și ascunderea paginii opresc înregistrarea și marchează întreruperea. Noua cameră primește o sesiune proprie.

Verifică indicatorul și așteaptă **Salvat** înainte să închizi fila. Ultimele opt caractere identifică directorul, iar numărul de octeți confirmă cât video a primit serverul. „Salvat · întrerupt” înseamnă că arhiva este scrisă, dar proba s-a oprit prematur. „Salvare eșuată” indică o problemă la înregistrare sau scriere. De la pornirea înregistrării până la finalizarea salvării, aplicația cere browserului să te avertizeze dacă închizi sau reîncarci fila. Avertismentul nu este garantat. La închidere bruscă se pot pierde ultimul fragment, semnalări și marcaje. Fișierele `.part` sunt incomplete. Un jurnal rămas cu `archive: pending` nu confirmă finalizarea.

Jurnalul local separat de export conține momentele pornirii, analizei și opririi, durata în milisecunde, sursa, starea completă sau întreruptă, motivul opririi, pauzele, erorile, rezoluția, zoomul, zona și claritatea. Pentru semnalările automate din varianta clasică păstrează momentul cadrului și afișării, durata observată, nivelul X-ului, configurația și decizia operatorului dacă există (`verified` sau `dismiss`). Verdictul se poate salva și după oprire cât timp semnalul este în listă și sesiunea este disponibilă. La cameră, `recording_ms` măsoară momentul semnalării față de pornirea înregistrării, iar `frame_ms` față de pornirea analizei.

Serverul acceptă scrieri numai prin conexiune directă pe interfața locală, cu aceeași origine HTTP, gazdă și port, fără redirecționare prin proxy. Arhiva nu are index sau rută de citire. Conținutul rămâne local în afara depozitului, fără publicare ori transfer extern de către aplicație. Fișierele video pot conține date personale. Protejează directorul și șterge manual probele când analiza s-a încheiat. Aplicația nu criptează și nu șterge automat arhiva.

O eroare de salvare poate sosi după ce începi altă probă. Panoul păstrează până la patru avertismente detaliate și numără separat erorile mai vechi. Poți închide avertismentele după verificare. Dacă dai un verdict în timp ce o salvare este în curs, așteaptă confirmarea scrierii care conține și acea decizie.

### Cum citești diagnosticul local de postură

În modul rapid, secțiunea `diagnostics` poate rămâne goală, deoarece aplicația analizează doar imaginea. În varianta clasică, după înregistrarea unei probe cu camera, caută în `session.json` secțiunea opțională `diagnostics`. Pentru un marcaj la 5,3 s, verifică în `seconds` rândul cu `recording_second` egal cu 5 și secundele anterioare. Timpul pornește de la REC, iar prima secundă are numărul 0.

- `pose_model` indică modelul consemnat (`lite-cpu`, `heavy-gpu` sau `full-gpu`). Câmpul poate rămâne `null` dacă proba se oprește devreme. `heavy-gpu` poate desemna Auto cu una sau două persoane ori Heavy de grup. Când modelul cerut nu pornește și aplicația trece la Lite, `fallback_from` precizează modelul încercat, `heavy-gpu` sau `full-gpu`. În jurnale mai vechi, trecerea de la Auto la Lite putea apărea eronat drept `dual-gpu`. Auto încearcă numai Heavy pe GPU.
- `first_frame_recording_ms` indică începutul primei analize consemnate, în milisecunde de la REC. Poate rămâne `null` dacă nu s-a analizat niciun cadru.
- `frames` numără cadrele analizate, iar `x_active` pe cele cu cel puțin un X în observare, inclusiv înainte de semnalare. `max_hold_ms` este durata maximă observată pentru un X în acel interval. Durata poate depăși o secundă dacă gestul a început mai devreme.
- `approximate` grupează indicii pentru cadrele fără X activ, precum absența posturii sau repere slabe la coate și încheieturi. Același cadru poate apărea în ambele contoare pentru articulații. Pentru semnalările efective verifică `events`.

Se păstrează cel mult 1.800 de secunde cu analize. Secundele fără eșantioane lipsesc, iar `truncated: true` indică depășirea acestei limite. Aplicația poate salva jurnalul fără diagnostic dacă cererea depășește 1 MiB sau dacă serverul local respinge schema. Diagnosticul nu conține imagini ori coordonate de articulații și lipsește din exportul anonim.

### Limite și teste izolate

Serverul scrie jurnalul prin înlocuire atomică, la evenimente, periodic la 5 s și la final. Verifică ordinea fragmentelor de maximum 2 MiB, dimensiunea originalului și spațiul liber, cu o rezervă de 128 MiB. Jurnalul trimis are o limită de 1 MiB. Coada camerei se oprește peste 32 MiB în așteptare. Un browser fără înregistrare compatibilă, un disc lent, lipsa de spațiu sau o eroare a serverului pot lăsa o arhivă incompletă. Analiza poate continua. Serverul ține pentru actualizări cel mult 128 de sesiuni, cu expirare după 6 ore de inactivitate sau la repornire.

`npm test` folosește directoare temporare și servere izolate pentru probe sintetice. Pentru o verificare manuală izolată, definește în procesul serverului `VOOST_X_TESTS_DIR` cu o cale absolută către un director temporar dedicat, în afara depozitului. Numai cu această variabilă, `PORT` poate desemna un alt port local pentru test. Deschide aceeași adresă HTTP de loopback pe portul ales. Fără variabila de test arhivarea rămâne limitată la portul 8796. Nu adăuga în Git fișierele de probă.

## Ce urmărește detectorul clasic

Contează intersecția din interiorul celor două antebrațe. Pentru cameră și fișiere video cerem două lanțuri umăr–cot–încheietură plauzibile din aceeași poziție MediaPipe. Când lipsesc reperele feței, folosim doi umeri aproximativ orizontali. În **Cameră** și **Video local**, verificarea obișnuită cere cel puțin 0,50 pentru vizibilitatea și prezența fiecăruia dintre cei doi umeri, cele două coate și cele două încheieturi. Pragul clasificatorului de postură este 0,50. Simularea păstrează pragul antrenat de 0,65. În prim-plan se aplică și verificarea cu reperele degetelor descrisă mai sus. Distanța dintre umeri estimează scara și poziția capului. În demo, liniile colorate pot confirma legătura brațelor și când mulțimea acoperă marcajele umerilor. La finalul simulării apare și un X peste față.

Verificăm continuitatea fiecărui braț de la umăr până la încheietură. Când sunt clare, șoldurile susțin orientarea trunchiului. Reperele degetului mic, arătătorului și degetului mare ajută la verificarea legăturii mâinii cu încheietura. Cel puțin două repere oferă o aproximare a poziției mâinii, fără contur precis al palmei. Un pumn închis sau degete ascunse sunt acceptabile dacă brațele sunt clare. Nu se identifică automat ceasuri, inele ori unghii.

**Verificarea experimentală la încheieturi** folosește trei repere Pose de la fiecare mână din același cadru. Degetul mic, arătătorul și degetul mare trebuie să apară grupate în prelungirea antebrațului. Pumnii contribuie doar la măsurarea deschiderii X-ului. Pentru un X oblic, detectorul poate verifica și direcția celor două antebrațe în raport cu poziția estimată a capului.

Pentru verificarea direcției pumnilor, umerii, coatele, încheieturile și reperele degetelor trebuie să fie în cadru. Distanța dintre umeri trebuie să atingă cel puțin 46 px și 18% din latura scurtă a monitorului. Se ia minimul dintre vizibilitate (`visibility`) și prezență (`presence`, implicit 1). Pragurile minime sunt 0,50 pentru fiecare umăr, 0,30 pentru fiecare cot, 0,08 pentru fiecare încheietură și `Number.EPSILON` pentru fiecare deget.

### Cum se măsoară continuitatea

La cameră și video, analiza preia cel mai recent cadru prezentat, de cel mult 15 ori pe secundă. În **Video local**, la redare continuă, aplicația alege cel mult un cadru din fiecare interval de **80 ms** măsurat pe durata fișierului. Intervalele ratate se sar. Dacă browserul nu oferă `requestVideoFrameCallback`, aplicația se bazează pe avansul ceasului video, care poate ascunde un blocaj. Două cadre distincte pot arăta identic. Indicatorul „analize/s” măsoară ritmul analizelor pe o fereastră de până la două secunde. „Lent” avertizează că, la acest ritm, cele șase observații ar necesita mai mult de 1,2 s.

Cronometrul adună doar intervalele dintre observații consecutive compatibile. Cadrele cu același marcaj de timp și intervalele neobservate nu adaugă timp. La cameră și video, mesajul „Se așteaptă brațul” indică o pauză în care progresul poate fi păstrat. La revenire, schimbarea poziției, scării sau formei brațelor poate anula progresul. După mai mult de 0,45 s fără o asociere validă, măsurarea reîncepe de la zero. Dacă două posturi par să împartă aceeași articulație, detectorul poate respinge asocierea chiar și când una dintre posturi este incompletă.

Pentru a limita duplicatele, detectorul poate păstra temporar asocierea unui X deja semnalat chiar dacă un reper al degetelor devine neplauzibil. Ambele brațe trebuie să rămână complet vizibile, încrucișate și compatibile cu aceeași postură. Această excepție nu poate confirma un gest nou. Coboară brațele vizibil între încercări. Detectorul poate recunoaște încheierea gestului după cel puțin 0,85 s de repaus observat.

După mai mult de 900 ms fără cadre noi, apare „Imagine întreruptă”. La cameră, marcajele manuale sunt suspendate până revin cadrele. Chiar dacă imaginea revine, oprirea camerei încheie proba cu starea „întreruptă”. Reia proba de la început pentru măsurători. O asociere anatomică greșită rămâne posibilă. Aplicația nu folosește recunoaștere facială ori identități persistente.

## Zoom și verificarea unui detaliu în varianta clasică

În **Cameră** sau **Video local**, după pornire, atinge zona de interes pentru 3×. Reglează zoomul digital între 1× și 12×. Poți muta centrul din imaginea mare sau direct din miniatura întregii surse. Cu tastatura, folosește Enter și săgețile pe imagine. „Reset 1×” revine la cadrul complet livrat de dispozitiv. La video poți schimba zona și în pauză.

**Se analizează doar dreptunghiul verde din miniatură.** Lasă în el și capul, și brațele. Dimensiunile în pixeli indică zona extrasă din video înainte de redimensionarea pentru monitor, care are latura mare de cel mult 960 px. O mutare sau schimbare de zoom reîncepe măsurarea duratei X-ului, păstrând semnalările deja emise. În timpul unei mișcări continue a camerei, când o singură postură rămâne vizibilă, detectorul folosește deplasarea anterioară pentru asociere numai dacă vede ambele coate și ambele încheieturi în poziții relative compatibile. Timpul pierdut prin dispariția posturii nu contribuie la confirmare. La schimbarea dimensiunilor sursei, inclusiv la rotație, imaginea revine la 1×.

Camera solicită rezoluție mare și modul nativ. Dacă dispozitivul respinge cerința strictă de redimensionare, aplicația reîncearcă cu aceeași cameră și preferința pentru modul nativ. Controlul separat „Zoom cameră” apare doar dacă dispozitivul raportează intervalul și valoarea curentă. Verificăm valoarea după aplicare. Ansamblul arată atunci tot ce mai livrează camera. „Reset 1×” resetează doar zoomul digital.

**Claritate** reglează contrastul local al contururilor între 0 și 100, implicit 100. „Original” comută pe imaginea live fără filtru sau marcaje, în aceeași încadrare. Modificarea clarității păstrează zoomul și cronometrul gestului. Filtrul propriu încearcă WebGL 2 în browser. Indicatorul afișează GPU când rendererul grafic este recunoscut, WebGL 2 cu GPU neconfirmat dacă browserul nu oferă suficiente informații sau CPU la indisponibilitate, randare software cunoscută ori pierderea contextului. Este un indicator al metodei folosite, fără măsurarea încărcării fizice. Pose Lite, analiza mâinilor și modelul 2× rulează pe CPU. Alegerea Heavy GPU sau Full GPU se aplică doar estimării posturii.

Apasă **Clarifică zona AI 2×** sau deschide o semnalare și alege **Clarifică semnalul AI 2×**. Comută între original și estimare pentru același cadru fix, fără liniile desenate de detector. Intensitatea aleasă la deschidere combină interpolarea biliniară (0) cu rezultatul modelului local (100). La semnalare se folosește zona din jurul brațelor de la momentul semnalului. Pentru viteză, latura mare a imaginii de intrare este limitată la 512 px. Timpul afișat în milisecunde măsoară calculul în Web Worker, fără pornirea acestuia și afișare. Monitorizarea continuă în timpul comparației dacă sursa rulează. Închiderea comparației anulează calculul în curs.

Imaginea 2× este **o estimare**. Poate accentua zgomotul sau introduce contururi greșite. Verifică originalul. Modelul Pose folosește cadrul sau decupajul la rezoluția de analiză. Numai Full oglindește această intrare înainte de a estima postura. Filtrul de claritate, estimarea 2× și marcajele nu intră în detecție, în original sau în sursa înregistrată. Exportul anonim și `window.voostExport()` păstrează formatul inițial.

## Limite

Acesta este un prototip pentru probe controlate. O persoană poate dansa făcând un X identic. Distanța, lumina, ocluziile, mișcarea camerei și suprapunerile pot împiedica detecția. Absența unei semnalări nu exclude o cerere de ajutor. Zona indică scena de probă și nu localizează precis participantul. Aplicația nu înlocuiește observarea umană sau serviciile de urgență.

## Surse și contribuții

- **Receptor DJI Mini 2**. La cererea lui Alex din 12.12.2026, agenți Codex cu GPT-6.3 Astra au creat separat lansatorul Windows, serviciul local, panoul cu QR, clientul video și integrarea cu REC. Repere tehnice publice sunt [DJI Fly pentru RC-N1](https://support.dji.com/help/content?customId=en-us03400006727&lang=en&paperDocType=paper&re=US&spaceId=34), [Mini 2](https://www.dji.com/support/product/mini-2), [WebRTC](https://www.w3.org/TR/webrtc/) și [WHEP, draft 03](https://www.ietf.org/archive/id/draft-ietf-wish-whep-03.html). Aplicația proprietară DJI Fly rulează separat pe telefon. Versiunea instalată pe telefon se verifică la proba fizică.
- **Programe externe pe laptop**. [MediaMTX 1.22.1](https://github.com/bluenviron/mediamtx/releases/tag/v1.22.1) pentru Windows amd64, [MIT](https://github.com/bluenviron/mediamtx/blob/v1.22.1/LICENSE), primește fluxul. [Tailscale 1.104.7](https://tailscale.com/download) asigură rețeaua privată preexistentă, cu [codul public BSD-3-Clause](https://github.com/tailscale/tailscale/blob/main/LICENSE) și condițiile serviciului separat. Codul QR este generat în memorie cu Python 3.13, [qrcode 8.2](https://pypi.org/project/qrcode/8.2/) sub licență BSD și [Pillow 12.3.0](https://pypi.org/project/pillow/12.3.0/) sub MIT-CMU. Aceste programe rămân instalate separat.
- **Probă de integrare**. Codex a transmis local o siluetă sintetică Voost X la 1280 × 720, 30 fps, cu FFmpeg 9.0.1, a verificat semnalarea în Chrome 158 prin Playwright 1.65.2 și a verificat cu ffprobe arhiva fără sunet. Probe separate prin interfața locală și IP-ul privat al aceluiași laptop. Rezultatele acoperă transportul simulat și salvarea, fără date de antrenare suplimentare. Nu estimează recunoașterea în teren.

- Proiect dezvoltat în timpul HackStage dintr-un depozit gol, începând la 12 decembrie 2026. Alex a definit gestul și scenariul. Codex cu GPT-6.3 Astra a contribuit la cod, interfață, animație, simulări, teste și documentație. Deciziile confirmate de Alex la 12 decembrie includ X-ul la nivelul capului, claritatea independentă de zoom, arhivarea noilor probe de laptop și înregistrarea probelor fără semnal pentru analiză ulterioară. Implementarea folosește API-urile native Canvas 2D, WebGL 2, MediaRecorder, Fetch și modulele standard Node.js 22.23.2. Testele suplimentare folosesc poziții, pixeli, marcaje temporale și fragmente binare sintetice create aici, fără biblioteci sau seturi de date suplimentare.
- **Bibliotecă**. [package-lock.json](package-lock.json) fixează [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.22-rc.20250304) la versiunea `0.10.22-rc.20250304` și declară licența Apache-2.0. [Documentația Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js) descrie estimarea posturii.
- **Modele Google preantrenate**. [setup.js](setup.js) fixează sursele, varianta float16, versiunea 1 și amprentele SHA-256 de mai jos. Fișierele `.task` sunt excluse din Git. Scripturile locale de antrenare nu le modifică.

| Model și sursă | Fișier local | SHA-256 |
| --- | --- | --- |
| [Pose Landmarker Lite](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task) | `pose.task` | `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a` |
| [Pose Landmarker Heavy](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task) | `pose-heavy.task` | `64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b` |
| [Pose Landmarker Full](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task) | `pose-full.task` | `4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad` |
| [Gesture Recognizer](https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task) | `gesture_recognizer.task` | `97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482` |

Fișele publicate de LiteRT Community pentru [Pose Lite](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Lite), [Heavy](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Heavy), [Full](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Full) și [Gesture Recognizer](https://huggingface.co/litert-community/MediaPipe-GestureRecognizer) indică Apache-2.0. Sursele efective sunt fișierele Google din tabel. Verificarea SHA-256 confirmă versiunea descărcată. Nu am comparat octet cu octet pachetele Google cu cele din fișele LiteRT. Pentru arhitectură și datele de antrenare consultă [fișa BlazePose GHUM 3D](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20BlazePose%20GHUM%203D.pdf).

- **Verificarea în prim-plan**. Codex cu GPT-6.3 Astra a documentat [încadrarea](vision.js) și [verificarea la încheieturi](detector.js) pe baza codului și a testelor sintetice. Performanța modelului pe imagini reale cu pumnii închiși nu a fost verificată independent.
- **Postură și mâini**. Codex a contribuit la selecția Heavy, revenirea la Lite, afișarea celor 21 de puncte pe mână și testele sintetice. [vision.js](vision.js) configurează căutarea posturii cu pragul 0,32 în prim-plan și 0,50 în modurile pentru cel mult patru persoane. [hands-worker.js](hands-worker.js) folosește 0,35 pentru detectarea mâinilor și 0,40 pentru prezență. Etichetele „Pumn” și „Palmă deschisă” cer un scor de cel puțin 0,65. [skeleton.js](skeleton.js) folosește reperele Pose existente, fără alt model. În cadrul brut, verificarea mâinilor asociază `Left` cu brațul 11–13–15 și `Right` cu brațul 12–14–16. Vezi [schimbarea convenției de etichetare în MediaPipe](https://github.com/google-ai-edge/mediapipe/commit/ed0c8d8). Etichetele pot fi incerte când mâinile se acoperă. Codex a verificat prin rulări locale separarea indiciilor, afișarea scheletului și navigarea la cel mai recent indiciu.
- **Harta de mișcare, versiunea 2**. Un agent Codex cu GPT-6.3 Astra a adăugat estimarea pe o fereastră scurtă și teste de stabilitate la schimbarea direcției. Verificarea se face cu `node --test test/motion.test.mjs test/motion-stability.test.mjs`, pe repere sintetice. Se păstrează sursele și dependențele versiunii 1.
- **Harta de mișcare, versiunea 1**. La cererea lui Alex din 12 decembrie 2026, doi agenți Codex cu GPT-6.3 Astra au creat separat pentru acest proiect comparația mișcării, panoul și probele sintetice. Codex a integrat contribuțiile și a verificat lupa și prioritatea pe coordonate sintetice cu `node --test test/motion.test.mjs`. Harta folosește reperele Pose existente și Canvas 2D, fără model, bibliotecă, licență externă sau set de date suplimentar. Aceste teste nu măsoară performanța în mulțimi reale.
- **Clasificarea semnului X în varianta clasică** combină verificări geometrice cu un clasificator antrenat pe poziții sintetice generate aici. [train.js](train.js) generează până la 12.000 de exemple de antrenare, 2.400 de validare și 4.000 de test. Comanda `npm run train` regenerează ponderile și pragul din `classifier.js`. Aceste date nu măsoară capacitatea de detecție în mulțimi.
- **Clarificarea 2×, versiunea 1**, a fost dezvoltată de la zero în proiect cu ajutorul Codex. Comanda `npm run train:detail` regenerează local `detail-weights.js` din 60.000 de exemple procedurale cu muchii, benzi, intersecții și discuri, cu sămânța 12122026. Scriptul `train-detail.js` reduce mostre de 6 × 6 la 3 × 3 și învață prin regresie regularizată diferențele pentru cei patru subpixeli centrali. Direcția contrastului selectează una dintre cinci regresii cu 32 de coeficienți fiecare. Fără fotografii, date externe, ponderi preantrenate sau biblioteci noi. Testele compară eroarea cu interpolarea biliniară pe alte exemple procedurale. Rezultatul nu măsoară fidelitatea pe filmări reale.
- **Continuitate și arhivă**. Agenți Codex cu GPT-6.3 Astra au creat din cerințele proiectului verificarea temporală, preluarea cadrelor noi, confirmarea ultimei scrieri și teste Node sintetice. Coordonatorul a verificat integrarea locală în Chrome. Fără dependențe sau date externe suplimentare.
- **Evaluare externă**. Instrumentul independent folosește Python 3.13.2. Probele de interfață folosesc Playwright 1.65.2 (Apache-2.0) și Google Chrome 158.0.8127.108. O imagine sintetică independentă a fost generată cu OpenAI ImageGen pentru a verifica traseul video și camera virtuală. FFmpeg 9.0.1 a fost folosit pentru pregătirea probelor locale. Înregistrările, imaginile, adnotările independente și rezultatele nu se livrează în Git.
- Pentru o explorare separată a limitelor de vizibilitate au fost consultate filmări Beach, Please! 2025 de la [FocusPress](https://focuspress.ro/video-young-thug-yeat-si-swae-lee-au-aprins-atmosfera-in-prima-zi-de-beach-please-2025/), [Rețete și Vedete](https://retetesivedete.ro/spectacole-si-evenimente/tzanca-uraganu-a-ajuns-de-rasul-internetului-la-festivalul-beach-please-s-au-adunat-sutiene-pe-scena) și [Trăiește Muzica](https://traiestemuzica.ro/special/cum-a-fost-la-beach-please-2025/). Nu avem o licență confirmată de redistribuire. Filmările sunt excluse din produs, demonstrație, antrenare și evaluarea oficială. Nu au adnotări independente care să permită estimarea ratelor reale de eroare.

[Termeni](GLOSSARY.md) · [Regula gestului](docs/adr/0002-gestul-la-cap.md) · [Claritate](docs/adr/0003-claritate.md) · [Arhivare](docs/adr/0004-probe-laptop.md) · [Probă fără semnal](docs/adr/0005-proba-fara-semnal.md) · [Două fotografii](docs/adr/0006-doua-fotografii.md)
