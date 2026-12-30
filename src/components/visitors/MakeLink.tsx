"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { postLink } from "@/lib/visitors/journey";
import type { PostRef } from "@/lib/visitors/journey";
import { CopyLine } from "./CopyLine";

/** The places a link can be put today. postLink() knows two more, for captions and stories. */
const PLACES = [
  { place: "facebook", label: "Facebook post" },
  { place: "bio", label: "Instagram bio" },
  { place: "dm", label: "Instagram message" },
  { place: "email", label: "Email" },
] as const;

const field = "h-8 w-full rounded-lg border border-slate-300 bg-transparent px-2 text-sm dark:border-slate-600 dark:bg-slate-800";

export function MakeLink({ hosts, posts }: { hosts: string[]; posts: PostRef[] }) {
  const [host, setHost] = useState(hosts[0] ?? "");
  const [postId, setPostId] = useState(posts[0]?.postId ?? "");
  const [place, setPlace] = useState<(typeof PLACES)[number]["place"]>("facebook");
  const site = hosts.includes(host) ? host : hosts[0]; // a site added just now

  return (
    <Card>
      <CardHeader>
        <CardTitle>Make a link</CardTitle>
        <CardDescription>A link to a post&apos;s own page that says which post it was and where it stood.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!site || posts.length === 0 ? (
          <p className="text-muted-foreground">
            {!site ? "Add a site first." : "No posted post in the content library has a Notion page id, which the link needs."}
          </p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <span>Post</span>
                <select className={field} value={postId} onChange={(e) => setPostId(e.target.value)}>
                  {posts.map((post) => <option key={post.postId} value={post.postId}>{post.title}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span>Where it goes</span>
                <select className={field} value={place} onChange={(e) => setPlace(e.target.value as typeof place)}>
                  {PLACES.map((one) => <option key={one.place} value={one.place}>{one.label}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span>Site</span>
                <select className={field} value={site} onChange={(e) => setHost(e.target.value)}>
                  {hosts.map((one) => <option key={one} value={one}>{one}</option>)}
                </select>
              </label>
            </div>
            <CopyLine text={postLink({ site, postId: posts.some((post) => post.postId === postId) ? postId : posts[0].postId, place })} label="the link" />
          </>
        )}
      </CardContent>
    </Card>
  );
}
