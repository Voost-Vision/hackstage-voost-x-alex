# Voost X · reguli de lucru

Responsabilul este cel indicat în README. Cadrul de lucru a fost confirmat de Alex pe 12 decembrie 2026 în urma documentelor primite de la Radu la 11:17 și a actualizării Mesh 3408bdf. Responsabilul fiecărui proiect decide prioritățile, aprobă produsul și validează demo-ul. Voost Rescue Mesh este proiectul separat al lui Radu. Ghidul, Autobuze, Agentul telefonic și Secunda Zero rămân în pauză.

## Înainte de lucru

- Citește README, GLOSSARY și deciziile din docs/adr. Cere coordonarea responsabilului când apar suprapuneri. Un colaborator din cealaltă echipă intervine numai la solicitarea responsabilului pe o sarcină clar delimitată.
- Alex cere pentru fiecare subagent, inclusiv delegări ulterioare, modelul gpt-6.3-astra cu reasoningEffort=xhigh și serviceTier=priority. Verifică toate cele trei înainte de a porni. Dacă nu le poți aplica sau confirma, anunță și nu substitui. Alex a cerut pe 12 decembrie 2026 omiterea skill-ului codex-budget-guard.
- Din 12 decembrie 2026, la cererea directă a lui Alex, echipa de 100 de roluri rămâne disponibilă pentru fiecare etapă Voost X. Coordonatorul de timp repartizează munca independentă către nouă echipe de specialitate, fiecare cu un responsabil și zece specialiști. La primirea unei cereri, la finalizări și la blocaje verifică sarcinile pregătite, repartizează rolurile eliberate și solicită agenți suplimentari când toți cei potriviți sunt ocupați și platforma permite. Păstrează un responsabil pentru fiecare livrabil. Distinge rolurile planificate, lansările confirmate și rezultatele verificate. Nu deduce simultaneitatea din numărul de rapoarte.
- O sarcină de implementare pornește într-o sesiune nouă, limitată la acest repo, din cerințe și criterii observabile. Cercetarea altui produs este în sesiune separată, numai în citire. Cine a văzut altă soluție ori a primit explicații despre ea nu implementează produsul.
- Verifică starea main, ramurile, activitatea colegilor și proveniența contribuțiilor. Pentru contribuții simultane folosește ramuri și copii separate și un singur autor activ pentru fiecare fișier. Nu suprascrie munca altuia.

## Construcție și istoric

Construiește de la zero pe durata HackStage, inclusiv probele și materialele echipei. Fără copiere, traducere sau preluare de cod, pseudocod, prompturi, setări, fișiere ori rezultate din repetiții sau alte proiecte. Singurele surse externe tehnice admise sunt documentația publică și componentele publice cu licență compatibilă. Izolează contribuțiile incerte și anunță responsabilul. Documentează în README fiecare sursă, versiune, licență, set de date și rolul AI.

Verifică înainte de fiecare commit fișierele și sursele. Păstrează datele și autorii reali. Corecțiile se fac prin commituri noi, fără squash, amend, rebase pe istoricul existent sau push forțat. Verifică din nou main înainte de integrare și repetă demonstrația. Nu publica, nu acorda acces, nu genera costuri fără autorizația aplicabilă.

## Evaluare și comunicare

- Dezvoltă pe probe create aici. Folosește pentru demo numai imagini sintetice sau probe de concurs cu consimțământ. Fără identificare, camere de festival, alerte reale sau filmări în Git. Păstrează separat orice explorare externă. Nicio ajustare după răspunsurile de control.
- Evaluatorul independent păstrează în afara Git referințele, cazurile de control și rezultatele. Evaluează la viteză normală o revizie fixă. Separă imaginile sintetice de cele cu voluntari, raportează timpii cadrului și ai afișării, încercările, ratările, duplicatele, zonele greșite, întreruperile și alarmele false. O rulare oprită înainte de final este invalidă. Nu extrapola la festival.
- La cererea lui Alex din 12.12.2026, păstrează la Alex rapoartele tehnice, modelele și rezultatele probelor Voost X. Nu le trimite automat lui Radu. Pentru cererile punctuale și nevoile echipei rămâne valabilă autorizarea separată. Fără imagini, date personale sau referințe de control. Agentul de comunicare gestionează corelarea. Nu retrimite livrări incerte.
- În docs/adr păstrează numai deciziile de produs confirmate, cu numere succesive verificate înainte de integrare și titlu din perspectiva participantului sau operatorului. Explică alegerea și consecința în 1–3 propoziții. Leagă deciziile care se înlocuiesc și actualizează scenariul și glosarul. Păstrează implementarea și propunerile în afara ADR.

Conform [regulamentului](https://hackstage.ai/rules), perioada de construcție este 12 decembrie 2026 ora 10:00 – 13 decembrie 2026 ora 10:00, București. Verifică actualizările oficiale. Actualizarea lui Radu de la 11:27 păstrează demonstrațiile autonome. O prezentare comună cu două căi de ajutor rămâne o propunere. Integrarea tehnică este opțională. Pentru predarea privată sunt necesare conturile comunicate oficial și autorizarea accesului de citire.
