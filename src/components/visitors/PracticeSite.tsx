"use client";

import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { postLink } from "@/lib/visitors/journey";
import { sendJson } from "./send";

interface Post { id: string; title: string }

/** The form secret of the practice site, kept in this browser only. A real site keeps it on its server. */
const SECRET_KEY = "practice_form_secret";
const PAGES: Record<string, string> = { "/": "Home", "/selling": "Selling", "/buying": "Buying", "/about": "About", "/contact": "Contact", "/links": "Saw a post? Tap it" };
const TEXT = "This is practice text. Stay on a page for 15 seconds or more and it counts as read. The visitor script measures only the time the page is on screen.";

export function PracticeSite({ accountId, siteId, posts }: { accountId: string; siteId: string | null; posts: Post[] }) {
  const router = useRouter();
  const [path, setPath] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const post = posts.find((one) => path === pathOf(one));

  // Back and Forward, as on a real site.
  useEffect(() => {
    const follow = () => setPath(window.location.pathname);
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);

  useEffect(() => {
    if (path !== null) document.title = `${post?.title ?? PAGES[path] ?? "Practice"} | Practice site`;
  }, [path, post]);

  async function setUp() {
    setMessage(null);
    const answer = await sendJson<{ formSecret: string }>("POST", `/api/accounts/${accountId}/sites`, { host: window.location.hostname });
    if (!answer.ok) return setMessage(answer.error);
    window.localStorage.setItem(SECRET_KEY, answer.data.formSecret);
    router.refresh();
  }

  /** The address is set before the script loads, so it sees the way in as it would on a real site. */
  function arrive(address: string) {
    window.history.replaceState(null, "", address);
    setPath(window.location.pathname);
    window.setTimeout(() => {
      const script = document.createElement("script");
      script.src = `${window.location.origin}/w.js`;
      script.dataset.site = siteId!;
      document.body.appendChild(script);
    }, 100);
  }

  function open(next: string) {
    setMessage(null);
    setPath(next);
    window.history.pushState(null, "", next);
  }

  async function sendForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const visitId = (window as unknown as { waterline?: { visitId(): string | null } }).waterline?.visitId() ?? null;
    const secret = window.localStorage.getItem(SECRET_KEY);
    if (!visitId) return setMessage("Nothing is being recorded in this browser, so there is no visit to tie the form to.");
    if (!secret) return setMessage("Only the browser that set up the practice site can send its form.");
    // What a real site's server does after it has sent the lead.
    const answer = await fetch("/api/visit/lead", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ siteId, visitId, name: form.get("name"), contact: form.get("contact") }),
    }).catch(() => null);
    setMessage(answer?.ok ? "Sent. Your visits here now carry that name on the Visitors page." : "That didn't work. Try again in a moment.");
  }

  /** Forgets who this browser is, so the next visit is by someone new. */
  function startOver() {
    window.localStorage.removeItem("w_visit");
    window.localStorage.removeItem("w_answer");
    window.location.assign(`/accounts/${accountId}/visitors/practice`);
  }

  const strip = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b bg-muted px-4 py-2 text-sm">
      <span className="font-medium">Practice site</span>
      <span className="text-muted-foreground">Use its own links, since a reload leaves it.</span>
      <button type="button" className="ml-auto underline underline-offset-4" onClick={startOver}>Come back as someone new</button>
      <a className="underline underline-offset-4" href={`/accounts/${accountId}/visitors/practice`}>Arrive again</a>
      <a className="underline underline-offset-4" href={`/accounts/${accountId}/visitors`}>See the visits</a>
    </div>
  );

  if (!siteId) {
    return (
      <Frame strip={strip}>
        <h1 className="text-2xl font-bold">Set up the practice site</h1>
        <p>A made-up website to try the visitor script on. Its visits show on this account&apos;s Visitors page, next to any real ones.</p>
        <Button onClick={setUp}>Set it up</Button>
        {message && <p role="alert">{message}</p>}
      </Frame>
    );
  }

  if (path === null) {
    const site = "practice.invalid";
    const waysIn = posts.slice(0, 4).map((one) => ({ label: `Facebook post: ${one.title}`, address: addressOf(postLink({ site, postId: one.id, place: "facebook" })) }));
    return (
      <Frame strip={strip}>
        <h1 className="text-2xl font-bold">How do you arrive?</h1>
        <ul className="space-y-2">
          {[...waysIn,
            { label: "Link in the Instagram bio", address: "/links?utm_source=instagram&utm_medium=bio" },
            { label: "Typed the address", address: "/" },
          ].map(({ label, address }) => (
            <li key={label}><Button variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left" onClick={() => arrive(address)}>{label}</Button></li>
          ))}
        </ul>
        {posts.length === 0 && <p className="text-muted-foreground">This account has no public posts in the content library, so there is no post to arrive from.</p>}
      </Frame>
    );
  }

  return (
    <Frame strip={strip}>
      <nav aria-label="Practice site" className="flex flex-wrap gap-4">
        {Object.entries(PAGES).filter(([to]) => to !== "/links").map(([to, name]) => (
          <button key={to} type="button" aria-current={to === path ? "page" : undefined}
            className={to === path ? "min-h-11 font-medium underline underline-offset-4" : "min-h-11 text-muted-foreground hover:text-foreground"} onClick={() => open(to)}>{name}</button>
        ))}
      </nav>
      <h1 className="text-3xl font-bold">{post?.title ?? PAGES[path] ?? "Not a page here"}</h1>
      <p>{TEXT}</p>
      {(path === "/links" || path === "/") && posts.length > 0 && (
        <ul className="space-y-2">
          {posts.map((one) => (
            <li key={one.id}><button type="button" className="min-h-11 text-left underline underline-offset-4" onClick={() => open(pathOf(one))}>{one.title}</button></li>
          ))}
        </ul>
      )}
      <Button data-w="booking" variant="outline" onClick={() => setMessage("Counted as a tap on booking.")}>Book a call</Button>
      {path === "/contact" && (
        <form onSubmit={sendForm} className="max-w-sm space-y-2">
          <Input name="name" aria-label="Name" placeholder="Name (made up)" required />
          <Input name="contact" type="email" aria-label="Email" placeholder="Email (made up)" required />
          <Button type="submit">Send</Button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </Frame>
  );
}

function pathOf(post: Post): string {
  return `/p/${post.id.replace(/-/g, "").toLowerCase()}`;
}

/** The part after the domain. */
function addressOf(link: string): string {
  const { pathname, search } = new URL(link);
  return pathname + search;
}

function Frame({ strip, children }: { strip: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-background">
      {strip}
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-8">{children}</main>
    </div>
  );
}
