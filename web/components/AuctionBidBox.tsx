"use client";
import { useCallback, useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import SaleCountdown from "@/components/SaleCountdown";
import {
  getAuction, getAuctionBids, placeAuctionBid, checkoutAuction,
  type MarketplaceAuction, type MarketplaceBid,
} from "@/lib/api";

interface AuctionBidBoxProps {
  initialAuction: MarketplaceAuction;
  ownerId: string;
  loginPath: string;
}

export default function AuctionBidBox({ initialAuction, ownerId, loginPath }: AuctionBidBoxProps) {
  const [auction, setAuction] = useState<MarketplaceAuction>(initialAuction);
  const [bids, setBids] = useState<MarketplaceBid[]>([]);
  const [amount, setAmount] = useState<string>(String(Math.ceil(Number(initialAuction.minimum_next_bid_xaf))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [paidOrderId, setPaidOrderId] = useState<string | null>(null);

  useEffect(() => {
    const t = localStorage.getItem("access_token");
    setToken(t);
    try {
      const raw = localStorage.getItem("user");
      if (raw) setViewerId(JSON.parse(raw)?.id ?? null);
    } catch {
      setViewerId(null);
    }
  }, []);

  const refresh = useCallback(async (authToken: string | null) => {
    try {
      const [latest, history] = await Promise.all([
        getAuction(initialAuction.id, authToken ?? undefined),
        getAuctionBids(initialAuction.id, authToken ?? undefined),
      ]);
      setAuction(latest);
      setBids(history.results);
      setAmount((prev) => {
        const min = Math.ceil(Number(latest.minimum_next_bid_xaf));
        return Number(prev) < min ? String(min) : prev;
      });
    } catch {
      // Ignore transient polling errors
    }
  }, [initialAuction.id]);

  useEffect(() => {
    void refresh(token);
    if (!auction.is_live) return;
    const id = window.setInterval(() => void refresh(token), 8000);
    return () => window.clearInterval(id);
  }, [auction.is_live, refresh, token]);

  const minNext = Math.ceil(Number(auction.minimum_next_bid_xaf));
  const step = Math.max(100, Math.ceil(Number(auction.min_increment_xaf)));
  const isOwner = viewerId !== null && viewerId === ownerId;
  const currentPrice = auction.highest_bid_xaf ?? auction.starting_bid_xaf;

  async function submitBid(bidValue: number) {
    if (!token) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await placeAuctionBid(auction.id, bidValue, token);
      setAuction(res.auction);
      setBids((prev) => [res.bid, ...prev]);
      setAmount(String(Math.ceil(Number(res.auction.minimum_next_bid_xaf))));
      setSuccess(`Bid of ${bidValue.toLocaleString()} XAF placed!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not place bid.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-amber-200 bg-gradient-to-b from-amber-50/70 to-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${
          auction.is_live ? "bg-amber-500 text-white" : "bg-slate-200 text-slate-700"
        }`}>
          <span aria-hidden>🔨</span>
          {auction.is_live ? "Live Auction" : auction.status.replace("_", " ")}
        </span>
        <span className="text-xs font-semibold text-slate-600">
          {auction.bid_count} {auction.bid_count === 1 ? "bid" : "bids"}
        </span>
      </div>

      <div className="mt-4 flex items-baseline justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            {auction.highest_bid_xaf ? "Current highest bid" : "Starting bid"}
          </p>
          <p className="mt-0.5 font-[family-name:var(--font-display)] text-2xl font-bold text-[var(--navy)]">
            {Number(currentPrice).toLocaleString()} <span className="text-sm font-semibold text-slate-500">XAF</span>
          </p>
        </div>
        {auction.is_live && (
          <div className="text-right">
            <SaleCountdown endsAt={auction.ends_at} className="text-xs font-bold text-red-700" />
          </div>
        )}
      </div>

      {auction.is_leading && (
        <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
          ✓ You are currently the highest bidder
        </p>
      )}

      {!auction.reserve_met && auction.bid_count > 0 && (
        <p className="mt-2 text-xs text-amber-800">Reserve price not yet met</p>
      )}

      {auction.is_live && !isOwner && (
        <div className="mt-4 space-y-3 border-t border-amber-200/60 pt-4">
          {!token ? (
            <Link
              href={loginPath}
              className="block w-full rounded-xl bg-[var(--navy)] px-4 py-2.5 text-center text-sm font-bold text-white transition hover:bg-[#25396a]"
            >
              Sign in to place a bid
            </Link>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {[minNext, minNext + step, minNext + step * 4].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setAmount(String(preset));
                      void submitBid(preset);
                    }}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-bold text-[var(--navy)] transition hover:bg-amber-50 disabled:opacity-50"
                  >
                    {preset.toLocaleString()} XAF
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = Number(amount);
                  if (!Number.isFinite(parsed) || parsed < minNext) {
                    setError(`Minimum bid is ${minNext.toLocaleString()} XAF.`);
                    return;
                  }
                  void submitBid(parsed);
                }}
                className="flex gap-2"
              >
                <input
                  type="number"
                  min={minNext}
                  step="100"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  aria-label="Bid amount in XAF"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-[var(--navy)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="shrink-0 rounded-xl bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#25396a] disabled:opacity-50"
                >
                  {busy ? "Bidding..." : "Place Bid"}
                </button>
              </form>
              <p className="text-[11px] text-slate-500">
                Minimum next bid: {minNext.toLocaleString()} XAF (increment {step.toLocaleString()} XAF)
              </p>
            </>
          )}
        </div>
      )}

      {auction.is_leading && auction.status === "WON_UNPAID" && !paidOrderId && (
        <div className="mt-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-4">
          <p className="text-sm font-bold text-emerald-900">🎉 You won this auction! Complete payment to claim it.</p>
          {auction.pay_by && (
            <p className="text-xs text-emerald-800">Pay before {new Date(auction.pay_by).toLocaleString()}</p>
          )}
          {!token ? (
            <Link href={loginPath} className="block w-full rounded-xl bg-emerald-600 px-4 py-2 text-center text-sm font-bold text-white hover:bg-emerald-700">
              Sign in to pay
            </Link>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError("");
                try {
                  const order = await checkoutAuction(auction.id, { phone_number: phone }, token);
                  setPaidOrderId(order.id);
                  setSuccess(`Order created (${Number(order.amount_xaf).toLocaleString()} XAF).`);
                  void refresh(token);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Could not complete checkout.");
                } finally {
                  setBusy(false);
                }
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Mobile Money phone (e.g. 670000000)"
                aria-label="Mobile Money phone number"
                className="w-full rounded-xl border border-emerald-300 bg-white px-3 py-2 text-sm text-slate-900"
              />
              <button
                type="submit"
                disabled={busy}
                className="shrink-0 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? "Processing..." : `Pay ${Number(currentPrice).toLocaleString()} XAF`}
              </button>
            </form>
          )}
        </div>
      )}

      {paidOrderId && (
        <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
          ✓ Payment initiated! <Link href="/marketplace/orders" className="underline">View your orders</Link>
        </p>
      )}

      {isOwner && auction.is_live && (
        <p className="mt-3 rounded-xl bg-slate-100 px-3 py-2 text-xs text-slate-600">
          Your listing is currently in an active auction.
        </p>
      )}

      {error && <p role="alert" className="mt-3 text-xs font-semibold text-red-600">{error}</p>}
      {success && <p role="status" className="mt-3 text-xs font-semibold text-emerald-700">{success}</p>}

      {bids.length > 0 && (
        <div className="mt-4 border-t border-slate-200/80 pt-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Recent bids</p>
          <ul className="max-h-36 space-y-1.5 overflow-y-auto text-xs">
            {bids.slice(0, 6).map((b, idx) => (
              <li key={b.id} className="flex items-center justify-between rounded-lg bg-white/80 px-2.5 py-1.5">
                <span className="font-medium text-slate-700">
                  {b.bidder_label} {b.is_you && <span className="font-bold text-[var(--navy)]">(You)</span>}
                  {idx === 0 && <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">Leading</span>}
                </span>
                <span className="font-bold text-slate-900">{Number(b.amount_xaf).toLocaleString()} XAF</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
