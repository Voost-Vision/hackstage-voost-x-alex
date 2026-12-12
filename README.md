# Voost X

**HackStage 2026 · Voost Vision · Responsabil de proiect Alex**

O persoană fără telefon poate ridica ambele brațe și încrucișa antebrațele cât mai sus, deasupra capului. Operatorul vede un posibil semn X, zona de probă și momentul înregistrat. Verifică imaginea înainte de a interpreta semnalul. Aplicația nu identifică persoane și nu trimite echipe de intervenție.

## Pornire

Am folosit Node.js 22 pe Windows. Deschide terminalul în acest director și rulează comenzile următoare. În PowerShell poți folosi `npm.cmd` dacă scriptul `npm.ps1` este dezactivat.

```sh
npm ci --ignore-scripts
npm run setup
npm test
npm start
```

Primele două comenzi au nevoie de internet. Modelul se descarcă direct de la Google. Verificăm SHA-256 înainte de utilizare. Fișierele modelului și biblioteca WebAssembly sunt servite apoi local. Deschide [aplicația de pe laptop](http://127.0.0.1:8796/). Serverul ascultă doar pe interfața locală. Pe telefon ai nevoie de o conexiune HTTPS privată către server, cu certificat acceptat de browser. Adresa 127.0.0.1 pe telefon desemnează telefonul însuși.

## Cum faci o probă

1. **Demo**. Apasă „Pornește” și urmărește secvența de un minut. Scena Nord este o zonă fictivă. Detectorul citește reperele colorate din pixelii animației. Poți pune pauză sau relua de la început.
2. **Cameră**. Alege camera, apoi apasă „Pornește camera” și acordă permisiunea. Folosește numai voluntari care și-au dat acordul. Lasă spațiu în imagine deasupra capului. Ridică brațele cât mai sus. Menține intersecția antebrațelor vizibil deasupra capului aproximativ două secunde. Testează apoi o ridicare în V, aplauze, un X jos și două persoane cu brațe suprapuse. Oprește camera la final.
3. **Video local**. Selectează o probă proprie în format compatibil cu browserul. Apasă „Pornește”. Browserul analizează local fișierul. Pentru măsurători folosește viteza normală, pagina vizibilă și o rulare completă, fără pauze.
4. **De verificat**. Deschide o semnalare, verifică poziția brațelor și închide-o ca posibilă confuzie sau după verificare. Acțiunile sunt locale. Exportul JSON anonim conține sursa, starea, durata și evenimentele, fără cadre. Schimbarea sursei ori resetarea șterge lista curentă.

## Limite

Acesta este un prototip pentru probe controlate. O persoană poate dansa făcând un X identic. Distanța, lumina, ocluziile, mișcarea camerei și suprapunerile pot împiedica detecția. Absența unei semnalări nu exclude o cerere de ajutor. Zona indică scena de probă și nu localizează precis participantul. Aplicația nu înlocuiește observarea umană sau serviciile de urgență.

## Surse și contribuții

- Proiect dezvoltat în timpul HackStage dintr-un depozit gol, începând la 12 decembrie 2026. Alex a definit gestul și scenariul. Codex cu GPT-6.3 Astra a contribuit la cod, interfață, animație, simulări, teste și documentație.
- **Analiza imaginilor de cameră și a fișierelor** folosește [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.22-rc.20250304), versiunea 0.10.22-rc.20250304, Apache-2.0. [Documentația Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js) descrie inferența de poziții. Folosim [Pose Landmarker Lite, float16, versiunea 1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task) preantrenat de Google, conform [fișei BlazePose GHUM 3D](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20BlazePose%20GHUM%203D.pdf), Apache-2.0. Modelul nu este inclus în Git și nu a fost reantrenat.
- **Clasificarea gestului** este dezvoltată aici. Datele de antrenare sunt poziții sintetice generate în proiect. Comanda `npm run train` regenerează parametrii. Testele unitare folosesc modulul de testare din Node.js. Datele simulate nu măsoară capacitatea de detecție în mulțimi.
- **Evaluare externă**. Instrumentul independent folosește Python 3.13.2. Probele de interfață folosesc Playwright 1.65.2 (Apache-2.0) și Google Chrome 158.0.8127.108. O imagine sintetică independentă a fost generată cu OpenAI ImageGen pentru a verifica traseul video și camera virtuală. FFmpeg 9.0.1 a fost folosit pentru pregătirea probelor locale. Înregistrările, imaginile, adnotările independente și rezultatele nu se livrează în Git.
- Pentru o explorare separată a limitelor de vizibilitate au fost consultate filmări Beach, Please! 2025 de la [FocusPress](https://focuspress.ro/video-young-thug-yeat-si-swae-lee-au-aprins-atmosfera-in-prima-zi-de-beach-please-2025/), [Rețete și Vedete](https://retetesivedete.ro/spectacole-si-evenimente/tzanca-uraganu-a-ajuns-de-rasul-internetului-la-festivalul-beach-please-s-au-adunat-sutiene-pe-scena) și [Trăiește Muzica](https://traiestemuzica.ro/special/cum-a-fost-la-beach-please-2025/). Nu avem o licență confirmată de redistribuire. Filmările sunt excluse din produs, demonstrație, antrenare și evaluarea oficială. Nu au adnotări independente care să permită estimarea ratelor reale de eroare.

[Termeni](GLOSSARY.md) · [Decizia de produs](docs/adr/0001-gestul-deasupra-capului.md)
