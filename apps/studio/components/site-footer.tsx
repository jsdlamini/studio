"use client";

import { usePathname } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { FooterShareLink } from "@wiserfiles/ui";
import { BirdCredit } from "@/components/drawings";
import FlyingBird from "@/components/flying-bird";
import styles from "./site-footer.module.css";

type Props = {
  /** Set by the front page, which has these sections on it and scrolls inside itself. */
  onHome?: boolean;
  /** Set by any screen that scrolls inside itself. */
  inside?: boolean;
  learn?: boolean;
  contests?: boolean;
  stamps?: boolean;
};

export function StudioFooter({ onHome = false, inside = onHome, learn = true, contests = false, stamps }: Props) {
  const { isSignedIn } = useAuth();
  const home = onHome ? "" : "/?view=projects";
  // Plain links: Learn and the front page share an address, and only a fresh load moves between them.
  return (
    <footer className={`${styles.foot} ${inside ? styles.inside : styles.below}`}>
      <div className={styles.wrap}>
        <FlyingBird className={styles.bird} left="calc(100% - 104px)" top="1px" />
        <div className={styles.columns}>
          <div className={styles.about}>
            <a href="/?view=projects" className={styles.brand}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icon.svg" alt="" width={38} height={38} />Studio
            </a>
            <p>Learn to code, keep up with your courses, and write up what you find.</p>
          </div>
          {learn || contests || (stamps ?? isSignedIn) ? (
            <nav aria-label="Practise">
              <h2>Practise</h2>
              <ul>
                {learn ? <li><a href="/?view=learn">Lessons</a></li> : null}
                {contests ? <li><a href="/?view=contests">Contests</a></li> : null}
                {stamps ?? isSignedIn ? <li><a href="/stamps">Stamp book</a></li> : null}
              </ul>
            </nav>
          ) : null}
          <nav aria-label="Your work">
            <h2>Your work</h2>
            <ul>
              <li><a href={`${home}#courses`}>Courses</a></li>
              <li><a href={`${home}#projects`}>Projects</a></li>
            </ul>
          </nav>
          <div>
            <h2>With others</h2>
            <ul>
              <li><a href="/join">Join a course</a></li>
              <li><FooterShareLink /></li>
            </ul>
          </div>
        </div>
        <div className={styles.end}>
          <p>Studio by <a href="https://spanway.si">Spanway</a></p>
          <BirdCredit />
        </div>
      </div>
    </footer>
  );
}

/** The footer under every ordinary page. The front page and Learn scroll
 *  inside themselves and bring their own; the editor and dashboard have none. */
export default function SiteFooter() {
  const pathname = usePathname();
  if (pathname === "/" || pathname.startsWith("/research-studio") || pathname.startsWith("/dashboard") || /^\/course\/\d+\/assignment\//.test(pathname)) {
    return null;
  }
  return <StudioFooter />;
}
