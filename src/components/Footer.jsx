import "../css/footer.css";

// Site footer: the contentinfo landmark with the disclaimer, data credits
// and the source link. Hidden on replay session pages by the Shell.
function Footer() {
  return (
    <footer className="footer">
      <p>
        F1 Dash is an unofficial fan project and isn&apos;t associated in any way with the Formula 1
        companies. F1, FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and
        related marks are trade marks of Formula One Licensing B.V.
      </p>
      <p>
        Results and schedules:{" "}
        <a href="https://github.com/jolpica/jolpica-f1" rel="noreferrer">
          Jolpica
        </a>
        {" · "}
        Replays:{" "}
        <a href="https://openf1.org" rel="noreferrer">
          OpenF1
        </a>{" "}
        (
        <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" rel="noreferrer">
          CC BY-NC-SA 4.0
        </a>
        )
        {" · "}
        Maps:{" "}
        <a href="https://openfreemap.org" rel="noreferrer">
          OpenFreeMap
        </a>{" "}
        ©{" "}
        <a href="https://www.openmaptiles.org/" rel="noreferrer">
          OpenMapTiles
        </a>{" "}
        ©{" "}
        <a href="https://www.openstreetmap.org/copyright" rel="noreferrer">
          OpenStreetMap contributors
        </a>
        {" · "}
        Circuit layouts:{" "}
        <a href="https://github.com/bacinger/f1-circuits" rel="noreferrer">
          bacinger/f1-circuits
        </a>
        {" · "}
        Weather:{" "}
        <a href="https://www.worldweatheronline.com" rel="noreferrer">
          World Weather Online
        </a>
        {" · "}
        News:{" "}
        <a href="https://webz.io" rel="noreferrer">
          Webz.io
        </a>
        {" · "}
        Videos:{" "}
        <a href="https://www.youtube.com" rel="noreferrer">
          YouTube
        </a>
        {" · "}
        Driver photos:{" "}
        <a href="https://www.wikipedia.org" rel="noreferrer">
          Wikipedia
        </a>
      </p>
      <p>
        <a href="https://github.com/iWesper/F1Dash" rel="noreferrer">
          Source code on GitHub
        </a>
      </p>
    </footer>
  );
}

export default Footer;
