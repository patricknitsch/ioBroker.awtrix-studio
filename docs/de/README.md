# Awtrix Studio für ioBroker

Apps, Indikatoren und Benachrichtigungen für Uhren mit [AWTRIX NG](https://blueforcer.github.io/awtrix-ng/), erstellt in einem Tab des Admins und vom Adapter aktuell gehalten.

## Voraussetzungen

- js-controller 8.0.2 oder neuer, Admin 8.4.0 oder neuer, Node.js 22 oder neuer
- Eine Uhr mit **AWTRIX NG** (Ulanzi TC001 oder TC002 mit NG geflasht, oder Eigenbau), MQTT auf ihrer Webseite eingeschaltet (**System → MQTT**)
- Ein MQTT-Broker, den die Uhr schon nutzt – oder keiner: Der Adapter kann selbst Broker sein

## Einrichtung

### Reiter MQTT

| Einstellung | Bedeutung |
|---|---|
| MQTT-Modus | **Client eines vorhandenen Brokers** (Mosquitto, MQTT-Adapter …) oder **Eigener Broker**: Die Uhren verbinden sich mit diesem Adapter. |
| Broker-Adresse, Port, TLS | Client-Modus: wo der Broker läuft. |
| Lauschen auf, Port | Eigener Broker: wo der Adapter lauscht (Standard 1883). In den MQTT-Einstellungen der Uhren den ioBroker-Host und diesen Port eintragen. |
| Anmeldung für MQTT | **Hier eingegeben** (Benutzername und Passwort darunter) oder **Aus den ioBroker-Zugangsdaten**: ein Login, einmal unter Systemeinstellungen → Zugangsdaten hinterlegt (Admin 7.9 oder neuer) und hier ausgewählt. |
| Benutzername, Passwort | Client: Anmeldung am Broker. Eigener Broker: was die Uhren senden müssen (leer: ohne Anmeldung). |

`info.connection` ist grün, solange der Adapter mit dem Broker verbunden ist bzw. sein eigener Broker läuft.

### Reiter Uhren

Eine Zeile pro Uhr: Name, **MQTT-Präfix** und ob sie aktiv ist. Die Anmeldung für die Webseite der Uhren (eingegeben oder aus den ioBroker-Zugangsdaten) ist nur nötig, wenn die Seite geschützt ist: Damit werden animierte Icons auf der Uhr gespeichert und die Reihenfolge der Apps gesetzt.

#### Das MQTT-Präfix finden

1. Die Webseite der Uhr im Browser öffnen. Die Uhr zeigt ihre IP-Adresse beim Start; der Router listet sie ebenfalls.
2. Unter **System → MQTT** MQTT einschalten und den Broker eintragen:
   - Client-Modus: Adresse, Port und Anmeldung deines Brokers (wie im Reiter MQTT);
   - eigener Broker: die Adresse des ioBroker-Hosts, der Port aus dem Reiter MQTT und, falls gesetzt, Benutzername und Passwort.
3. Das Feld **Prefix** auf dieser Seite ist das MQTT-Präfix, z. B. `awtrix_1f1b94` (es darf `/` enthalten). Genau so in die Tabelle eintragen.
4. Auf der Uhr speichern: Sie startet neu und verbindet sich.

Solange die Instanz läuft, listet der Reiter Uhren jede AWTRIX-NG-Uhr, die sie per MQTT sieht, mit Präfix, IP-Adresse und Firmware und ob sie schon eingerichtet ist. Eine Uhr, die noch nicht in der Tabelle steht, wird außerdem einmal im Log genannt (*Found an AWTRIX NG clock with the MQTT prefix …*).

## Der Studio-Tab

**Awtrix Studio** im Menü des Admins öffnen. Oben: das echte Display der Uhr, die angezeigte App und Knöpfe für vorherige und nächste App. Darunter: die Apps mit Live-Vorschau und Schalter, die drei Indikatoren und die Benachrichtigungen.

### Für alle Uhren gemeinsam

Apps, Indikatoren und Benachrichtigungen werden **einmal für alle Uhren** gespeichert. Bei mehr als einer Uhr hat jeder Editor ein Feld **Uhren**: auf allen Uhren (Standard, auch später hinzugefügte) oder auf den angehakten. Eine Änderung gilt auf jeder Uhr, auf der der Eintrag läuft; jede hat trotzdem ihren eigenen Ein/Aus-Schalter. Auf einer Uhr listet **Von anderen Uhren** die Einträge, die dort noch nicht laufen, mit **Auf dieser Uhr nutzen**. Löschen entfernt einen Eintrag von allen Uhren.

Auch die Namen sind gemeinsam: Zwei Uhren können keine verschiedenen Apps gleichen Namens haben.

Beim Update von 0.0.x werden die pro Uhr gespeicherten Einträge einmalig umgezogen: Derselbe Eintrag auf zwei Uhren wird einer, der auf beiden läuft; gleichnamige Einträge mit unterschiedlichem Inhalt bleiben getrennt, der zweite bekommt die ID der Uhr an den Namen gehängt (steht im Log). Die Schalter behalten ihre IDs und Werte.

### Einfache Apps

**Datenpunkt**, Beschriftung, Icon und Farben wählen; die Vorschau folgt jeder Eingabe.

Jedes Datenpunkt-Feld (App, Zeile, Icon, Fortschrittsbalken, Indikator, Benachrichtigung) hat einen Knopf zur **Auswahl eines vorhandenen Datenpunkts**. Am Laptop oder PC öffnet er den Auswahldialog des Admins, wie in anderen Adaptern. Auf dem Handy (Tab schmaler als 700 px) öffnet er eine bildschirmfüllende Liste für die Bedienung mit dem Finger: die Datenpunkte als Baum ihrer IDs mit Namen und aktuellem Wert, dazu eine Suche nach ID oder Name. Ein Tipp übernimmt den Datenpunkt.

| Einstellung | Wirkung |
|---|---|
| Datenpunkt | Der anzuzeigende ioBroker-Datenpunkt: Teil der ID oder des Namens tippen, oder mit dem Knopf neben dem Feld die Datenpunkt-Auswahl öffnen. |
| Beschriftung, Farbe | Optionaler Text vor dem Wert, optional in eigener Farbe. |
| Nachkommastellen, Einheit | Wert runden; Einheit des Datenpunkts (`common.unit`) oder eine eigene. |
| Ausblenden bei 0 | Praktisch für PV-Erzeugung nachts. |
| Datenpunkt hinzufügen | Bis zu fünf Datenpunkte in einer Zeile, jeder in seiner Farbe; einer ohne Wert verschwindet. |
| Farbe nach Wert | Fest, Stufen (zwei Schwellen) oder Verlauf (Vorlagen oder 2 bis 5 eigene Punkte). |
| Icon | Fest, nach Zustand (ein Icon pro Wert: Wetterlage, Fensterkontakt …) oder nach Wert (Stufen: Akku 0, 20, 50, 80 % …). |
| Fortschrittsbalken | Aus dem Datenpunkt der App oder einem anderen, zwischen zwei Werten. |
| Layout (TC002) | Wert, Titel und Wert, Wert und Balken, zwei Datenpunkte, Wert und Uhrzeit: über alle 52 × 16 LEDs. |
| Anzeige | Dauer, Scrollen, Textstil (Regenbogen, Verlauf, Blinken, Pulsieren), Hintergrund, Effekte, Overlays, Lebensdauer. |

Ein Datenpunkt ohne Wert (`null`, leer) blendet die App aus.

### Template-Apps

Ein Template ist der **Rumpf einer JavaScript-Funktion**. Es gibt eine Seite (Objekt), mehrere Seiten (Liste, sie wechseln sich ab) oder nichts zurück (`null` oder `[]`, die App verlässt die Schleife). Die Schlüssel sind die der [AWTRIX-NG-API für Pushed Apps](https://blueforcer.github.io/awtrix-ng/); einen unbekannten Schlüssel lehnt die Uhr ab, und der Tab zeigt den Grund.

Verfügbare Helfer:

| Helfer | Ergebnis |
|---|---|
| `val(id)` | Wert eines Datenpunkts (`null`, wenn keiner) |
| `num(id)` | Wert als Zahl oder `null` |
| `str(id)` | Wert als Text (`''`, wenn keiner) |
| `unit(id)`, `name(id)` | Einheit und Name aus dem Objekt |
| `ts(id)`, `lc(id)` | Zeitstempel und letzte Änderung |
| `is(id, wert)` | true, wenn der Datenpunkt den Wert hat (`true`/`false` passen auch zu `on`/`off`) |
| `exists(id)` | true, wenn der Datenpunkt einen Wert hat |
| `time(format)`, `now()` | aktuelle Zeit (`'HH:mm'`, `'DD.MM.YYYY'` …), ein `Date`; die App wird jede Minute neu berechnet |
| `fixed(n, d)`, `round(n, d)`, `clamp(n, lo, hi)`, `toNumber(x)`, `isNumber(x)` | Zahlen |
| `gradient(n, [[wert, farbe], …])`, `hex(farbe)`, `rgb(farbe)` | Farben |
| `image(name)` | ein Bild der Bibliothek als Data-URI, für `icon` (auch in `icons`); `null`, wenn es keines gibt |
| `display()` | der Bildschirm der Uhr, für die gerade gerechnet wird, `{width, height}` (32 x 8, bis die Uhr ihre Größe meldet): eine App, die Uhren verschiedener Breite teilen, zeichnet für jede passend, z. B. `const breit = display().width >= 64` |

Das Template wird neu berechnet, sobald sich ein gelesener Datenpunkt ändert, und nur gesendet, wenn sich das Ergebnis geändert hat. Es läuft in einem eigenen JavaScript-Kontext mit 250 ms Zeitlimit, ohne Zugriff auf Adapter oder Node.js.

```js
// Zwei Seiten im Wechsel
const t = num('hm-rpc.0.ABC123.1.TEMPERATURE');
if (t === null) return [];
return [
	{ text: fixed(t, 1) + '°C', icon: '2355', textColor: gradient(t, [[0, '#0066FF'], [25, '#FFFFFF'], [35, '#FF0000']]) },
	{ text: time('HH:mm') },
];
```

**In Template-Modus umwandeln** in einer einfachen App öffnet das Template, das sie erzeugt.

### Bildbibliothek

**Bilder** (neben Import und Export) speichert GIFs und JPEGs, auch animierte, einmal für alle Uhren der Instanz: höchstens 48 KB je Bild, unter einem Namen aus Buchstaben, Ziffern, `-` und `_`. **Aus LaMetric** übernimmt ein Icon der LaMetric-Galerie mit der Icon-Suche des Editors (animierte bleiben animiert); der Name ist zunächst `lametric_<id>`. Ein Template kann ein Galerie-Icon weiterhin direkt mit `icon: '2355'` nutzen; die Bibliothek hält es unter eigenem Namen und unabhängig von der Galerie. Ein Template nutzt ein Bild mit `image('name')`:

```js
return [
	{ icon: image('xmas_tree'), text: '20' },
	{ icon: image('sleigh') },
];
```

Das Template bleibt kurz (ein Template darf höchstens 20 000 Zeichen haben), und ein geändertes Bild ändert sich in jeder App, die es nutzt: Sie werden neu berechnet. Das Bild reist eingebettet in der MQTT-Nachricht der App mit; eine Seite damit muss also weiterhin in 8187 Byte passen. Die Dateien liegen im ioBroker-Dateispeicher (`awtrix-studio.0/images/`) und sind in jedem Backup enthalten. KI-Agenten verwalten sie mit den Nachrichten `images/list`, `images/get`, `images/save` und `images/delete` (siehe `help`).

### Indikatoren

Leuchten in einer Farbe, solange ein Datenpunkt einen Wert hat (Standard `true`), oder immer, mit einer Farbe nach Wert. Optional blinkend oder pulsierend.

Ein Indikator hat einen **Namen** (unter dem die Uhren ihn teilen) und eine **Position** (1 oben rechts, 2 rechts, 3 unten rechts). Jede Uhr hat pro Position einen Indikator; zwei Uhren können also auf derselben Position verschiedene Indikatoren zeigen. Indikatoren aus 0.0.x heißen wie ihre Position.

### Benachrichtigungen

Eine Benachrichtigung erscheint, wenn ihr Datenpunkt einen Wert **annimmt** (er war vorher bekannt und hatte einen anderen Wert) – mit ein oder zwei Zeilen (Text und/oder Datenpunkt), Icon, Dauer, Scroll-Wiederholungen, Ton, Halten, Einreihen und einer Sperrzeit. Sie kann wieder weggenommen werden, wenn der Datenpunkt den Wert verlässt. Jede wird mit eigenem Namen gesendet und über ihn weggenommen.

Sie wird eine halbe Sekunde nach dem Auslösen berechnet, damit Datenpunkte desselben Updates schon da sind: Der hass-Adapter schreibt zum Beispiel den `state` einer Entität vor ihren Attributen, die ein Template lesen kann.

### Verwendung im Objekte-Tab

Ab **Admin 8.3.28 mit js-controller 8** zeigt der Objekte-Tab, wo ein Datenpunkt verwendet wird (Objekt bearbeiten → Reiter **Verwendung**, im Objektbaum die Spalte _Verwendung_). Die Instanz meldet die Datenpunkte ihrer Apps, Indikatoren und Benachrichtigungen:

| Anzeige                                                                    | Herkunft                                                                     |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `App: <Name> › Wert` / `› Symbol` / `› Fortschritt` / `› Segment 2: Wert`  | im einfachen Modus gewählte Datenpunkte                                      |
| `Benachrichtigung: <Name> › Auslöser`                                      | der Datenpunkt, der eine Benachrichtigung auslöst                            |
| `App: <Name> › Vorlage` (_zur Laufzeit gesehen_)                           | Datenpunkte, die eine Vorlage beim letzten Rendern auf einer Uhr gelesen hat |

Alle werden gelesen und lösen ein neues Rendern aus. Ein Klick auf den Eintrag öffnet das Objekt des Elements (`awtrix-studio.0.items.<Ordner>.<Name>`). Datenpunkte von Vorlagen erscheinen, solange das Element auf einer Uhr läuft; Vorlagen von Benachrichtigungen werden nur beim Auslösen gelesen und erscheinen nicht. Bei gestoppter Instanz liest js-controller die Liste aus den gespeicherten Elementen (`lib/stateUsagesCollector.js`): Dann erscheinen nur die in den Elementen gewählten Datenpunkte, nicht die von Vorlagen gelesenen.

## Display im Device Manager und in Visualisierungen

Was eine Uhr gerade anzeigt, ist auch außerhalb des Studio-Tabs zu sehen, etwa einmal pro Sekunde aktualisiert. Das Bild hat immer das Seitenverhältnis des Displays der Uhr (32 × 8, 52 × 16, 64 × 8 …); bis die Uhr ihre Größe meldet, gilt 32 × 8.

- **Device Manager**: Jede eingerichtete Uhr ist eine Karte mit Name, MQTT-Präfix, Displaygröße, Verbindung und ihrem Display.
- **Web Component „AWTRIX-Display“** (`awtrix-studio-display`): für Oberflächen, die ioBroker-Web-Components anzeigen, z. B. vis-2, devices und aura.

| Einstellung | Bedeutung |
|---|---|
| Instanz | die Instanz des Adapters (Standard `awtrix-studio.0`) |
| Uhr | die angezeigte Uhr; leer: die erste Uhr der Instanz |

Das Display füllt die Breite oder Höhe des Widgets, je nachdem, was zuerst erreicht ist. Kann die Oberfläche das Widget mit dem Inhalt wachsen lassen, richtet sich die Höhe nach dem Display. Eine nicht erreichbare Uhr wird abgedunkelt mit einem Hinweis angezeigt.

Die Uhr wird nur nach ihrem Bild gefragt, solange es jemand ansieht; es wird nicht in Datenpunkte geschrieben.

## Datenpunkte

```
awtrix-studio.0
├── info.connection                       mit MQTT verbunden
├── items.apps.<name>, items.indicators.<name>, items.notifications.<name>
│                                         Einstellungen der Apps, Indikatoren, Benachrichtigungen (nur lesen)
└── <uhr>                                 Gerät, eines pro Uhr (ihr MQTT-Präfix)
    ├── info.online / unreachable / currentApp / ip / firmware
    ├── control.next / previous / republish   Knöpfe
    ├── control.switchApp                 App-Namen schreiben, um sie anzuzeigen
    ├── control.notify                    AWTRIX-NG-Benachrichtigung als JSON (oder Text) schreiben
    ├── apps.<name>.enabled               Schalter einer App
    ├── indicators.<name>.enabled            Schalter eines Indikators
    └── notifications.<name>.enabled / send / dismiss
```

Eine Uhr hat nur die Schalter der Einträge, die auf ihr laufen. Die Einstellungen jeder App, jedes Indikators und jeder Benachrichtigung liegen im `native` ihres Kanal-Objekts unter `items` (mit den Uhren, auf denen sie laufen): Sie sind in jedem ioBroker-Backup enthalten, und Speichern startet den Adapter nicht neu.

Aus einem Skript:

```js
sendTo('awtrix-studio.0', 'notify', { clock: 'awtrix_1f1b94', text: 'Hallo', icon: '2355', durationMs: 5000 });
```

## Systemzustand von Admin

Admin zeigt auf der Seite **Systemzustand**, was in der Installation nicht stimmt. Neben den eigenen Prüfungen (Instanz läuft, `info.connection`, `info.online` der Uhren) fragt er die Instanz (Nachricht `getHealth`, `common.supportedMessages.health`):

| Befund                              | Schwere | Wann                                                                                               |
| ----------------------------------- | ------- | -------------------------------------------------------------------------------------------------- |
| MQTT nicht gestartet                | Fehler  | der MQTT-Client oder der eigene Broker ließ sich nicht starten; der Grund steht im Log             |
| Keine Uhr eingerichtet              | Warnung | in den Einstellungen der Instanz ist keine Uhr eingerichtet                                        |
| Ignorierte Uhren                    | Warnung | das MQTT-Präfix einer Uhr in den Einstellungen ist ungültig oder doppelt (je Präfix)               |
| Elemente mit Fehlern in der Vorlage | Warnung | eine aktive App, ein Indikator oder eine Benachrichtigung lässt sich nicht darstellen (je Element) |
| Uhren, die Apps ablehnen            | Warnung | eine Uhr lehnt ein Element ab, z. B. weil es zu groß ist (je Uhr)                                  |

Ein Befund bleibt, solange der Zustand besteht; ein Klick auf Vorlagenfehler und Ablehnungen öffnet den Studio-Tab. Die Texte gibt es auf Englisch und Deutsch.

## Log

Auf Stufe info meldet das Log, wann der Adapter sich mit dem Broker verbindet (bzw. sein eigener Broker startet), wann sich eine Uhr mit dem eigenen Broker verbindet oder abgewiesen wird, wann eine Uhr online kommt oder offline geht, ihre Firmware, IP-Adresse und Displaygröße, und Uhren per MQTT, die noch nicht eingerichtet sind.

## KI-Agenten (MCP)

Die Instanz beantwortet die Nachricht `help` mit einer Beschreibung ihrer Nachrichten und Datenpunkte, geschrieben für KI-Agenten wie den MCP-Server von ioBroker (`send_to`) oder ioBroker.pi-agent, und meldet das in `common.supportedMessages.help`. Ein Agent liest sie vor seinem ersten `sendTo`; danach kann er Benachrichtigungen zeigen (`notify`), Apps schalten und über die Datenpunkte durch die Schleife blättern – Apps anlegen kann er nicht.

```js
sendTo('awtrix-studio.0', 'help', {}, answer => console.log(answer.help));
```

Die Liste `commands` der Antwort enthält auch `getHealth` (siehe [Systemzustand von Admin](#systemzustand-von-admin)) und `getStateUsages`; beide lesen nur.

## Icons

`icon` ist eine Nummer der LaMetric-Galerie (`2355` oder `lametric:2355`) oder der Name einer Icon-Datei auf der Uhr (`/ICONS`). Galerie-Icons werden einmal in den Datenordner der Instanz geladen (`iobroker-data/awtrix-studio.0/icons.json`) und mit der App gesendet; animierte werden auf der Uhr gespeichert (braucht ihre Webseite), damit sie abgespielt werden.

## Unterschiede zu Awtrix Studio für Home Assistant

- Nur AWTRIX NG.
- ioBroker-Datenpunkte statt Entitäten; keine Attribute (ein Datenpunkt ist ein Wert).
- Templates in JavaScript statt Jinja. Exportierte Template-Apps aus Home Assistant werden importiert, müssen aber umgeschrieben werden.
- Ein Datenpunkt gilt als „nicht verfügbar“, wenn er keinen Wert hat (`null`).
- Indikatoren und Benachrichtigungen vergleichen Werte als Text; `true`/`false` passen auch zu `on`/`off`.

## Fehlersuche

- *Noch keine Nachricht von dieser Uhr*: MQTT-Präfix prüfen, MQTT auf der Webseite der Uhr einschalten, und dass die Uhr denselben Broker nutzt (oder den des Adapters).
- *Von der Uhr abgelehnt*: Die Uhr kennt einen Schlüssel nicht; der Tab zeigt das Feld.
- *Nachricht zu groß*: AWTRIX NG verwirft Nachrichten über 8187 Bytes (Topic eingeschlossen); weniger Seiten oder ein kleineres Icon verwenden.
