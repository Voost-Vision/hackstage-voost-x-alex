# DJI Mini 2 · Proba la sol

**Ține drona la sol, cu motoarele oprite.** Folosește o zonă de probă și voluntari care și-au dat acordul. Voost X primește numai imaginea. Toate comenzile dronei rămân la pilot.

## Pornire

1. Conectează un iPhone sau Android cu DJI Fly la telecomanda RC-N1. Verifică imaginea în **GO FLY**. Telefonul are nevoie de internet și de acces la aceeași rețea privată Tailscale ca laptopul.
2. Pe laptop, pornește `node drone-start.mjs` din proiect. Păstrează terminalul deschis. În [panoul DJI](http://127.0.0.1:8797/?drone=1), apasă **Arată adresa și QR pentru telefon**. Copiază pe telefon adresa întreagă. Este privată și se schimbă la fiecare pornire. Ascunde codul după copiere.
3. În [DJI Fly](https://support.dji.com/help/content?customId=en-us03400006727&lang=en&paperDocType=paper&re=US&spaceId=34), alege **GO FLY → … → Transmission → Live Streaming Platforms → RTMP**. Lipește adresa completă, alege **720p** dacă opțiunea este disponibilă și pornește transmisia.
4. Așteaptă **Semnal primit pe receptor**. Pentru o singură persoană folosește **Automat · laptop**. Pentru mai multe persoane alege **Heavy GPU · grup** înainte de analiză. Bifează **Arhivare locală** dacă vrei să păstrezi proba. Apasă **Înregistrează proba**. Verifică imaginea în mișcare și indicatorul REC.
5. Cu umerii și coatele vizibile, stai cu brațele coborâte 3 secunde. Menține X-ul peste cap 3 secunde. Coboară brațele 3 secunde, apoi repetă cu X-ul la nivelul feței. Încheie cu brațele în V timp de 3 secunde. Poți folosi **Am făcut X** după fiecare X pentru a marca momentul, inclusiv la o ratare.
6. Apasă **Oprește și salvează** pe laptop și așteaptă **Salvat · complet**. Oprește transmisia în DJI Fly, apoi apasă Enter în terminalul receptorului. Arhiva este în `Documents/VoostX-Tests`. Verifică filmarea și jurnalul chiar dacă aplicația arată zero semnalări.

## Unde se salvează filmarea

În modul DJI, **camera** din jurnal înseamnă pista video a receptorului. Arhivarea folosește MediaRecorder pe laptop, fără sunet. Fișierul local este o recodare a fluxului primit. DJI Fly poate include microfonul telefonului în transmisia până la receptor. Alege microfon oprit în aplicație dacă opțiunea există. Nu distribui QR-ul sau adresa.

Proba pe laptop poate folosi imaginea live fără un card în dronă. [DJI indică 720p la 30 fps](https://www.dji.com/support/product/mini-2) pentru previzualizarea de pe telecomandă. Pentru originalul 4K este necesar un card microSD în Mini 2. [USB-C către laptop](https://support.dji.com/help/content?customId=en-us03400006743&lang=en&re=us&spaceId=34) este ruta de transfer al fișierelor. Pentru acestea, alege **Video local**.

## Dacă lipsește imaginea

- Începe cu imaginea din DJI Fly pe telefon. Verifică apoi internetul, Tailscale pe ambele dispozitive și, când apare solicitarea pe iPhone, permisiunea pentru rețeaua locală. Nu publica adresa pe internet. Nu modifica firewallul pentru această probă.
- Dacă ai repornit receptorul, rescanează codul și actualizează adresa din DJI Fly. Un receptor acceptă o singură transmisie pe adresa generată.
- Dacă imaginea se întrerupe, lasă fila vizibilă și așteaptă finalizarea probei întrerupte. După revenirea semnalului pornește manual o probă nouă. Nu se comută pe webcam. Schimbarea filei în timpul probei oprește înregistrarea.
- Un cadru larg poate ascunde articulațiile. Pentru evaluarea inițială alege o singură persoană apropiată, în lumină uniformă. Verifică fiecare semnalare în original.

## Instalare pe un alt laptop Windows

1. Urmează [pregătirea Voost X](README.md#pornire). Instalează și modelul Heavy pentru GPU dacă este compatibil. Verifică existența executabilelor Node 22, Python 3.13 cu qrcode 8.2 și Pillow 12.3.0, respectiv Tailscale conectat pe ambele dispozitive.
2. Descarcă arhiva oficială [MediaMTX v1.22.1 Windows amd64](https://github.com/bluenviron/mediamtx/releases/tag/v1.22.1). Verifică suma SHA-256 a arhivei, `6e089bab90e6bc95ac1493665935c27c6f0c317df085785f14ed704c366b80a2`. Păstrează executabilul și licența din arhivă în `%USERPROFILE%\Documents\VoostX-Drone\mediamtx-1.22.1`. Lansatorul verifică SHA-256 al executabilului.
3. Lansatorul rezervă TCP 19350 pe IPv4 Tailscale. Pe 127.0.0.1 utilizează TCP 8797, 18889, 19997 și UDP 18189. În modul de test `node drone-start.mjs --local --no-browser` inclusiv RTMP rămâne pe 127.0.0.1. Acest mod acceptă numai surse de test de pe laptop.
4. La finalul probei oprește receptorul cu Enter sau Ctrl+C. Dacă un port este deja ocupat, verifică dacă ai deja o fereastră a receptorului deschisă. Nu opri servicii necunoscute.
