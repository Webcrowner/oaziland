import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { cache } from "react";
import {
  getMarketplaceListing, getListingConditions, MARKETPLACE_CONDITION_TARGETS,
  type MarketplaceCategory, type WarehouseListing, type StoreListing, type BusinessListing, type CarListing, type GoodsListing,
} from "@/lib/api";
import AssetDetailView from "@/components/AssetDetailView";
import MarketplaceBuyBox from "@/components/MarketplaceBuyBox";
import FavoriteButton from "@/components/FavoriteButton";
import ReportContentButton from "@/components/ReportContentButton";
import HideForOwner from "@/components/HideForOwner";
import CarRentalBox from "@/components/CarRentalBox";
import { CarSpecSheet } from "@/components/CarSpecSheet";
import SimilarMarketplaceListings from "@/components/SimilarMarketplaceListings";
import SellerTrustCard from "@/components/SellerTrustCard";
import MarketplaceReviews from "@/components/MarketplaceReviews";
import FlashSalePrice from "@/components/FlashSalePrice";
import AuctionBidBox from "@/components/AuctionBidBox";
import { loginHref } from "@/lib/authRedirect";

const CATEGORIES: MarketplaceCategory[] = ["warehouses", "stores", "businesses", "cars", "goods"];
const SHARE_TITLES: Record<MarketplaceCategory, string> = { warehouses: "warehouse", stores: "store", businesses: "business", cars: "car", goods: "item" };
const BACK_KEYS: Record<MarketplaceCategory, string> = {
  warehouses: "backToWarehouses", stores: "backToStores", businesses: "backToBusinesses", cars: "backToCars", goods: "backToGoods",
};
const PRICE_BASIS_KEYS: Record<string, string> = {
  SALE: "forSale", RENT_NIGHTLY: "rentNight", RENT_WEEKLY: "rentWeek", RENT_MONTHLY: "rentMonth", RENT_ANNUAL: "rentYear", PER_TRIP: "perTrip",
};

type AnyListing = WarehouseListing & Partial<StoreListing> & Partial<BusinessListing> & Partial<CarListing> & Partial<GoodsListing>;
const getListing = cache((category: MarketplaceCategory, id: string) => getMarketplaceListing<AnyListing>(category, id));

/** The headline price: the cheapest in-stock version for items with options, else the current (flash-sale aware) price. */
function headlinePrice(listing: AnyListing): string {
  if (listing.has_variants && listing.price_from_xaf) return listing.price_from_xaf;
  return listing.on_sale ? listing.current_price_xaf ?? listing.price_xaf : listing.price_xaf;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; category: string; id: string }>;
}): Promise<Metadata> {
  const { locale, category, id } = await params;
  if (!CATEGORIES.includes(category as MarketplaceCategory)) return {};
  const listing = await getListing(category as MarketplaceCategory, id).catch(() => null);
  if (!listing) return {};

  const price = `${Number(headlinePrice(listing)).toLocaleString(locale)} XAF`;
  const description = listing.description.trim() || `${listing.title} · ${price}${listing.quarter_name ? ` · ${listing.quarter_name}` : ""}`;
  const images = listing.media.filter((item) => item.media_type === "PHOTO").map((item) => item.file_url);
  return {
    title: `${listing.title} — ${price} | Oaziland`,
    description,
    openGraph: {
      type: "website",
      title: listing.title,
      description,
      images,
    },
  };
}

export default async function MarketplaceDetailPage({
  params, searchParams,
}: {
  params: Promise<{ locale: string; category: string; id: string }>;
  searchParams: Promise<{ mediaFailed?: string; conditionsFailed?: string }>;
}) {
  const { category, id } = await params;
  const query = await searchParams;
  const mediaFailed = Number(query.mediaFailed) || 0;
  const conditionsFailed = query.conditionsFailed === "1";
  if (!CATEGORIES.includes(category as MarketplaceCategory)) notFound();
  const cat = category as MarketplaceCategory;

  const t = await getTranslations("AssetDetail");
  const tg = await getTranslations("MarketplaceGoods");
  const tc = await getTranslations("MarketplaceConditions");
  const listing = await getListing(cat, id).catch(() => null);
  if (!listing) notFound();
  const conditionItems = await getListingConditions(MARKETPLACE_CONDITION_TARGETS[cat], id).catch(() => []);
  const conditionRows: { primary: string; secondary?: string }[] = [];
  for (const item of conditionItems) {
    const c = item.structured_conditions;
    if (typeof c.min_lease_months === "number") conditionRows.push({ primary: t("condMinLease", { count: c.min_lease_months }) });
    if (typeof c.mileage_cap_km === "number") conditionRows.push({ primary: t("condMileageCap", { count: c.mileage_cap_km.toLocaleString() }) });
    if (c.deposit_required === true) conditionRows.push({ primary: t("condDeposit") });
    if (c.insurance_required === true) conditionRows.push({ primary: t("condInsurance") });
    if (c.driver_required === true) conditionRows.push({ primary: t("condDriver") });
    if (c.no_subletting === true) conditionRows.push({ primary: t("condNoSubletting") });
    if (c.viewing_appointment_only === true) conditionRows.push({ primary: t("condViewingOnly") });
    if (item.free_text_clause) conditionRows.push({ primary: t("condClause"), secondary: item.free_text_clause });
  }

  const facts: { label: string; value: string }[] = [];
  if (listing.item_category) facts.push({ label: t("itemCategory"), value: tg(`cat_${listing.item_category}`) });
  if (listing.condition) facts.push({ label: t("itemCondition"), value: tg(`cond_${listing.condition}`) });
  if (cat === "goods" && listing.quantity != null) facts.push({ label: t("quantityAvailable"), value: listing.quantity > 0 ? String(listing.quantity) : tg("soldOut") });
  if (listing.size_sqm) facts.push({ label: "m²", value: String(listing.size_sqm) });
  if (listing.frontage_meters) facts.push({ label: t("frontage"), value: `${listing.frontage_meters} m` });
  if (listing.seating_capacity) facts.push({ label: t("seats"), value: String(listing.seating_capacity) });
  const tcar = await getTranslations("CarListing");
  const car = cat === "cars" && listing.vehicle_spec ? (listing as unknown as CarListing) : null;
  const isDailyCar = car !== null && listing.price_basis === "RENT_NIGHTLY";
  if (car) {
    const v = car.vehicle_spec;
    // Headline facts, like the strip under a car title on AutoTrader; the full spec sheet follows below.
    facts.push({ label: `${v.make} ${v.model}`, value: String(v.year) });
    if (v.mileage_km != null) facts.push({ label: "km", value: v.mileage_km.toLocaleString() });
    if (v.fuel_type) facts.push({ label: tcar("fuelType"), value: tcar(`fuel_${v.fuel_type}`) });
    if (v.transmission) facts.push({ label: tcar("transmission"), value: tcar(`trans_${v.transmission}`) });
    if (v.vehicle_condition) facts.push({ label: tcar("condition"), value: tcar(`cond_${v.vehicle_condition}`) });
  }

  const extras: string[] = [];
  if (listing.includes_goodwill) extras.push(t("includesGoodwill"));
  if (listing.includes_inventory) extras.push(t("includesInventory"));
  if (listing.annual_revenue_xaf) extras.push(`${t("annualRevenue")}: ${Number(listing.annual_revenue_xaf).toLocaleString()} XAF`);

  const price = Number(listing.price_xaf).toLocaleString();
  const depositValue = Number(listing.security_deposit_xaf ?? 0);
  // The buyer is charged the price plus any refundable rental deposit in a single payment.
  const payTotal = (Number(listing.price_xaf) + depositValue).toLocaleString();
  if (depositValue > 0) conditionRows.unshift({ primary: t("condSecurityDeposit", { amount: depositValue.toLocaleString() }), secondary: t("condSecurityDepositNote") });
  const basisKey = PRICE_BASIS_KEYS[listing.price_basis];
  const priceSuffix = isDailyCar ? tcar("perDay") : basisKey ? t(basisKey) : "";
  const negotiable = car !== null && listing.price_basis === "SALE" && car.price_negotiable;
  // An expired listing can still be opened from a link or a chat, but can't be bought or booked until it's renewed.
  const availability = listing.is_expired ? "UNAVAILABLE" : listing.availability_status;
  const soldOut = cat === "goods" && listing.quantity === 0;
  const statusNote = listing.is_expired ? t("listingExpired") : soldOut ? tg("soldOut") : listing.availability_status === "UNDER_OFFER" ? t("listingUnderOffer") : listing.availability_status === "UNAVAILABLE" ? t("listingUnavailable") : "";
  const media = listing.media.map((m) => ({ id: m.id, url: m.file_url, media_type: m.media_type, is_primary: m.order === 0 }));
  const structuredData = {
    "@context": "https://schema.org",
    "@type": cat === "cars" ? "Vehicle" : "Product",
    name: listing.title,
    description: listing.description || undefined,
    image: listing.media.filter((item) => item.media_type === "PHOTO").map((item) => item.file_url),
    offers: {
      "@type": "Offer",
      priceCurrency: "XAF",
      price: headlinePrice(listing),
      availability: listing.availability_status === "AVAILABLE" && !soldOut
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
    },
  };

  return (
    <>
      {mediaFailed > 0 && (
        <p role="alert" className="mx-auto mt-4 max-w-6xl rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {t("mediaFailed", { count: mediaFailed })}
        </p>
      )}
      {conditionsFailed && (
        <p role="alert" className="mx-auto mt-4 max-w-6xl rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {tc("savedWithoutConditions")}
        </p>
      )}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }}
      />
      <AssetDetailView
        backHref={`/marketplace/${cat}`}
        backLabel={t(BACK_KEYS[cat])}
        title={listing.title}
        shareTitle={listing.title || SHARE_TITLES[cat]}
        location={listing.quarter_name ?? ""}
        photos={media}
        listerRole={listing.lister_role}
        isSale={listing.price_basis === "SALE"}
        ownerId={listing.lister_user}
        ownerName={listing.lister_name}
        description={listing.description}
        amenities={extras}
        facts={facts}
        sectionTitle={t("conditions")}
        rows={conditionRows}
        priceText={`${price} XAF${priceSuffix ? ` · ${priceSuffix}` : ""}${negotiable ? ` · ${tcar("negotiable")}` : ""}${statusNote ? ` · ${statusNote}` : ""}`}
        priceSlot={cat === "goods" && (listing.on_sale || listing.compare_at_price_xaf || listing.has_variants) ? (
          <FlashSalePrice
            priceXaf={listing.price_xaf} currentPriceXaf={listing.current_price_xaf ?? listing.price_xaf}
            onSale={Boolean(listing.on_sale)} saleEndsAt={listing.sale_ends_at ?? null} suffix={statusNote}
            compareAtXaf={listing.compare_at_price_xaf ?? null}
            fromXaf={listing.has_variants ? listing.price_from_xaf ?? listing.price_xaf : null}
          />
        ) : undefined}
        detailsSlot={car ? <CarSpecSheet car={car} /> : undefined}
        listingChat={{ category: cat, id: listing.id, isSale: listing.price_basis === "SALE" }}
        sellerSlot={<SellerTrustCard sellerId={listing.lister_user} listerRole={listing.lister_role} isSale={listing.price_basis === "SALE"} />}
        latitude={listing.latitude}
        longitude={listing.longitude}
        sharePath={`/marketplace/${cat}/${listing.id}`}
        sharePrice={price}
        mediaEndpoint={cat}
        assetId={listing.id}
        actionSlot={
          <div className="flex flex-col gap-3">
            {listing.auction && (
              <AuctionBidBox
                initialAuction={listing.auction}
                ownerId={listing.lister_user}
                loginPath={loginHref(`/marketplace/${cat}/${listing.id}`)}
              />
            )}
            {listing.auction?.is_live ? null : isDailyCar && car ? (
              <CarRentalBox car={{
                id: car.id, ownerId: car.lister_user, availability, driverOption: car.driver_option ?? "SELF_DRIVE",
                deliveryAvailable: Boolean(car.delivery_available), minDriverAge: car.min_driver_age ?? null, minLicenceYears: car.min_licence_years ?? null, instantBook: car.instant_book ?? true,
              }} />
            ) : (
            <MarketplaceBuyBox
              category={cat}
              listingId={listing.id}
              ownerId={listing.lister_user}
              availability={availability}
              isSale={listing.price_basis === "SALE"}
              amount={payTotal}
              askingXaf={Number(listing.price_xaf)}
              depositXaf={depositValue}
              allowOffers={Boolean(listing.allow_offers) && !listing.on_sale && !listing.has_variants}
              sellerOnVacation={Boolean(listing.seller_on_vacation)}
              goods={cat === "goods" ? {
                stock: Number(listing.quantity ?? 1),
                unitPriceXaf: Number(listing.on_sale ? listing.current_price_xaf ?? listing.price_xaf : listing.price_xaf),
                compareAtXaf: listing.compare_at_price_xaf ?? null,
                variants: listing.has_variants ? listing.variants ?? [] : undefined,
                options: [
                  ...(listing.pickup_available ? [{ method: "PICKUP" as const, feeXaf: 0 }] : []),
                  ...(listing.seller_delivery ? [{ method: "SELLER" as const, feeXaf: Number(listing.seller_delivery_fee_xaf ?? 0), note: listing.seller_delivery_areas || undefined }] : []),
                  ...(listing.courier_shipping ? [{ method: "COURIER" as const, feeXaf: Number(listing.courier_fee_xaf ?? 0), note: listing.courier_note || undefined }] : []),
                ],
              } : undefined}
            />
            )}
            <HideForOwner ownerId={listing.lister_user}>
              <FavoriteButton listingId={listing.id} variant="detail" />
              <ReportContentButton kind="listing" id={listing.id} />
            </HideForOwner>
          </div>
        }
      />
      <MarketplaceReviews category={cat} listingId={listing.id} />
      <SimilarMarketplaceListings category={cat} id={listing.id} />
    </>
  );
}
