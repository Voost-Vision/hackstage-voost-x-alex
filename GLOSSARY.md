# Termeni

- **Semn X** — participantul își încrucișează antebrațele deasupra capului sau la nivelul lui timp de cel puțin 1,2 s. Poate acoperi fața.
- **X rapid din imagine** — mod experimental care caută forma X în imaginea camerei sau a unui video local. Operatorul verifică dacă brațele aparțin aceleiași persoane, poziția față de cap și durata.
- **Lupă live** — decupaj mărit al zonei urmărite în cadrul curent. Poate apărea înaintea unui card.
- **Scor vizual** — măsură de la 0 la 100 a asemănării cu forma căutată. Pragul este strict peste 65. Scorul nu indică gravitatea situației.
- **Alertă vizuală de verificat** — card temporar creat după trei cadre distincte consecutive cu forme compatibile și scoruri peste prag. Conține cadrul larg inițial și, dacă este disponibil, un decupaj dintr-un cadru diferit, ulterior, la cel mult 600 ms.
- **Confirmat vizual** — forma căutată a obținut peste 65/100 și în decupaj. **Neconfirmat** acoperă și lipsa unui cadru nou. Ambele rezultate cer verificarea operatorului.
- **Semnalare** — eveniment automat din varianta clasică, inclus în listă și în export. Cardurile rapide rămân separate, doar în memoria paginii.
- **Două persoane · stânga și dreapta** — opțiune de prim-plan în varianta clasică. Câte o persoană stă de fiecare parte a imaginii, cu brațele vizibil separate.
- **Asociere ambiguă** — în varianta clasică lipsește legătura unui braț cu corpul sau există repere revendicate de mai multe siluete. Detectorul automat se abține când observă conflictul. Un indiciu poate rămâne pentru verificare manuală.
- **X în observare** — detectorul clasic urmărește o intersecție compatibilă. „X menținut” cere cel puțin 1,2 s și minimum șase observații acceptate.
- **Continuitate** — legătura dintre observațiile aceleiași posturi în varianta clasică. Timpul lipsă nu se adună. După mai mult de 0,45 s fără asociere, măsurarea reîncepe.

- **Receptor DJI** — procesul privat de pe laptop care primește video RTMP de la DJI Fly și îl face disponibil aplicației prin WebRTC. Telefonul conectat la telecomandă furnizează transmisia.
- **Semnal primit pe receptor** — există o transmisie la intrarea receptorului. Operatorul pornește analiza separat și verifică imaginea. Indicatorul REC confirmă înregistrarea pe laptop. „Salvat” confirmă scrierea pe disc.

- **Model de postură** — opțiunea prin care se estimează articulațiile. Pe laptopul local, „Automat” încearcă Heavy pentru una sau două persoane, iar „Full GPU” analizează un prim-plan oglindit. „Heavy GPU · grup” și „Lite CPU” caută cel mult patru posturi. Pe mobil, Lite este alegerea inițială.
- **Reperele degetelor din Pose** — poziții estimate odată cu brațele, în același cadru. În prim-plan pot susține o semnalare automată când ambele coate și încheieturi sunt măsurate, chiar dacă unele scoruri sunt mai mici. Sunt independente de „Mâini live”.
- **Prim-plan cu pumnii închiși** — opțiune de încadrare pentru formatul peisaj în „Automat · laptop”. Banda gri extinde doar copia analizată de Pose.
- **X aproape de încheieturi** — verificare automată în prim-plan în varianta clasică, independentă de bifă. Detectorul estimează direcția fiecărui pumn din trei repere Pose. Închiderea pumnului nu este confirmată de un model separat.
- **Schelet** — desen opțional al posturii, independent de „Mâini live”. Turcoaz continuu indică repere clare, iar chihlimbar punctat indică incertitudine. Desenul nu confirmă apartenența brațelor la aceeași persoană.
- **Mâini live** — marcaje temporare pentru cel mult două mâini. Când scheletul este ascuns, pot apărea și segmentele brațelor. „Pumn”, „Palmă deschisă” și „Mână” descriu imaginea și nu declanșează semnalări.
- **Indiciu** — cadru propus pentru verificare manuală pe baza palmelor sau a contururilor mânecilor. În prim-plan, două mâini ridicate detectate separat de Pose pot sugera un X chiar dacă poziția coatelor este incertă. Butonul galben de lângă ceas duce la cel mai recent indiciu. Indiciile nu generează semnalări automate și nu se exportă.
- **Cadru individual** — încadrare pentru o singură persoană, cu lateralele decupate și zona analizată indicată în verde în miniatură.
- **Pregătirea modelului** — încărcarea modelului și prima analiză de probă. Pe laptopul local, „Automat” și „Full GPU” o fac înainte de a cere acces la cameră.
- **REC** — înregistrarea camerei fără microfon. Cronometrul pornește odată cu înregistrarea, care poate începe înainte de analiza X.
- **Marcaj manual** — momentul din înregistrare când apeși „Am făcut X”, chiar dacă detectorul nu semnalează nimic. Este o indicație pentru revizuirea filmării și se păstrează separat de semnalări.
- **Diagnostic local** — secțiune opțională a jurnalului de înregistrare a camerei. Rezumă pe secunde cadrele analizate, prezența unui posibil X și eventualele probleme de vizibilitate. Lipsește din exportul anonim.
- **Zoom digital** — decupajul de 1–12× ales în varianta clasică din sursă pentru analiză și afișare.
- **Analiză X** — dimensiunea în pixeli a imaginii primite de modelul de postură din varianta clasică. Poate diferi de dimensiunea sursei și de cea a monitorului.
- **Claritate** — intensitatea 0–100 a filtrului live și a estimării AI pe cadru fix. Afectează numai imaginea de verificare.
- **Probă** — o rulare pornită în aplicație, până la final, oprire, resetare sau schimbarea sursei.
- **Arhivă locală** — jurnalul unei probe și, în funcție de sursă, fișierul original sau înregistrarea camerei fără microfon. Rămâne în directorul de pe laptop. Imaginile de pe cardurile rapide rămân doar în memoria paginii.
- **Zonă** — porțiunea văzută de cameră. Nu determină poziția exactă.
- **Alarmă falsă** — semnalare rămasă fără un gest de referință disponibil în acea zonă și la acel moment. Include duplicate și zone greșite.
- **Gest ratat** — gest de referință fără o semnalare asociată.
- **Imagine insuficientă** — sistemul nu poate evalua fiabil poziția brațelor. Nu se poate concluziona că nu este nevoie de ajutor.
