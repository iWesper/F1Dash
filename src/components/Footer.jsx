import { Link } from "react-router";
import "../css/footer.css";

// Site footer: the contentinfo landmark with the disclaimer and two links.
// Data credits and trademarks live on /credits. Hidden on replay session pages by the Shell.
function Footer() {
  return (
    <footer className="footer">
      <div className="footer__row">
        <p>F1 Dash is an unofficial fan project, not associated with the Formula 1 companies.</p>
        <nav className="footer__links" aria-label="About this site">
          <Link to="/credits" viewTransition>
            Credits
          </Link>
          <a href="https://github.com/iWesper/F1Dash" rel="noreferrer">
            Source code
          </a>
        </nav>
      </div>
    </footer>
  );
}

export default Footer;
