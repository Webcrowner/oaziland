"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import PostCard from "@/components/PostCard";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import { IconMessageCircle } from "@/components/Icons";
import { getPost, type SocialPost } from "@/lib/api";

/** One post on its own page: the target of a shared link and of comment and reaction notifications. */
export default function SinglePostPage() {
  const t = useTranslations("FeedPage");
  const params = useParams();
  const postId = params?.id as string;
  const [post, setPost] = useState<SocialPost | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");

  useEffect(() => {
    const token = localStorage.getItem("access_token") || undefined;
    void Promise.resolve()
      .then(() => getPost(postId, token))
      .then((data) => { setPost(data); setState("ready"); })
      .catch((err) => setState(err instanceof Error && err.message === "not_found" ? "missing" : "error"));
  }, [postId]);

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <div className="mb-5"><Button href="/feed" variant="secondary">{t("backToFeed")}</Button></div>
      {state === "loading" && <div role="status" aria-busy="true" aria-label={t("loading")} className="h-56 animate-pulse rounded-3xl bg-slate-100" />}
      {state === "missing" && <EmptyState icon={<IconMessageCircle size={28} />} title={t("postNotFound")} />}
      {state === "error" && <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">{t("loadFailed")}</p>}
      {state === "ready" && post && <PostCard post={post} startWithComments onDeleted={() => setState("missing")} />}
    </main>
  );
}
