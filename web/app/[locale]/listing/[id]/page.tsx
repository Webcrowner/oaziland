import { getTranslations } from "next-intl/server";
import { getListing, getListingConditions } from "@/lib/api";
import { notFound } from "next/navigation";
import { Link } from "@/i18n/navigation";
import ContactListingButton from "@/components/ContactListingButton";
import EscrowBookingButton from "@/components/EscrowBookingButton";
import JoinWaitlistButton from "@/components/JoinWaitlistButton";
import FavoriteButton from "@/components/FavoriteButton";
import ShareButton from "@/components/ShareButton";
import CompareButton from "@/components/CompareButton";
import PropertyMap from "@/components/PropertyMap";
import PhotoGallery from "@/components/PhotoGallery";
import OwnerMediaManager from "@/components/OwnerMediaManager";
import ListingOwnerActions from "@/components/ListingOwnerActions";
import SimilarListings from "@/components/SimilarListings";
import RateAndReport from "@/components/RateAndReport";
import ReportContentButton from "@/components/ReportContentButton";
import Badge from "@/components/ui/Badge";
import { NavGpsIcon } from "@/components/navIcons";
import type { Metadata } from "next";

const LISTER_ROLE_LABEL_KEYS: Record<string, string> = {
  AGENT: "listerAgentFull",
  AGENCY: "listerAgencyFull",
  PLATFORM: "listerPlatformFull",
};

function listerRoleLabelKey(role: string, listingType: string): string {
  if (role === "OWNER") {
    return listingType === "SALE" ? "listerOwnerSaleFull" : "listerOwnerFull";
  }
  return LISTER_ROLE_LABEL_KEYS[role] || "listerOwnerFull";
}

/** Small uppercase heading shared by every section of the details column. */
const sectionTitle = "mb-3 text-xs font-extrabold uppercase tracking-widest text-slate-500";

/** One headline figure (bedrooms, size...) as a tile: icon, big number, small label. */
function StatTile({ icon, value, label }: { icon: string; value: string | number; label: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
      <span className="text-2xl" aria-hidden="true">{icon}</span>
      <span className="flex flex-col leading-tight">
        <strong className="text-lg font-extrabold text-[var(--navy)]">{value}</strong>
        <span className="text-xs text-slate-500">{label}</span>
      </span>
    </div>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ id: string; locale: string }> }): Promise<Metadata> {
  const { id } = await params;
  const listing = await getListing(id).catch(() => null);
  if (!listing) return {};

  const price = Number(listing.price_xaf).toLocaleString();
  const typeLabel = listing.listing_type === "RENT" ? "For Rent" : "For Sale";
  const title = `${listing.property_asset.type} ${typeLabel} in ${listing.property_asset.quarter_name} — ${price} XAF | Oaziland`;
  const description = listing.property_asset.description
    ? listing.property_asset.description.slice(0, 155)
    : `${listing.property_asset.type} ${typeLabel.toLowerCase()} in ${listing.property_asset.quarter_name}, Cameroon. Verified listing on Oaziland.`;

  return {
    title,
    description,
    openGraph: { title, description, type: "website" },
    twitter: { card: "summary", title, description },
  };
}

/**
 * Listing detail — redesigned around the same real estate platform
 * patterns applied to Search: a real photo gallery leading the page,
 * an icon stat row, real amenities/rules/nearby-facilities badges
 * (all real data that existed but was never actually shown here), a
 * real conditions/rules section (the ListingCondition feature closed
 * earlier), a sticky contact sidebar on desktop, and a real "Similar
 * Listings" section closing out the page — the exact pattern that
 * keeps someone browsing instead of leaving after one listing.
 */
export default async function ListingDetailPage({ params }: { params: Promise<{ id: string; locale: string }> }) {
  const { id } = await params;
  const t = await getTranslations("ListingDetailPage");
  const locale = (await params).locale;
  const listing = await getListing(id).catch(() => null);
  if (!listing) notFound();

  const conditions = await getListingConditions("property.Listing", id).catch(() => []);

  const finishLabels: Record<string, string> = { MODERN: t("finishModern"), STANDARD: t("finishStandard") };
  const price = Number(listing.price_xaf).toLocaleString();
  const finish = finishLabels[listing.property_asset.finish_level] || null;
  const postedDate = listing.published_at
    ? new Date(listing.published_at).toLocaleDateString(locale === "fr" ? "fr-FR" : "en-US", { year: "numeric", month: "long", day: "numeric" })
    : null;

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "RealEstateListing",
    name: `${listing.property_asset.type} in ${listing.property_asset.quarter_name}`,
    price: listing.price_xaf,
    priceCurrency: "XAF",
    address: listing.property_asset.quarter_name,
  };

  return (
    <main>
      {/* eslint-disable-next-line react/no-danger */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />

      <div className="max-w-6xl mx-auto px-4 py-8">
        <PhotoGallery photos={listing.photos || []} />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Main content column */}
          <div className="lg:col-span-2">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-sm font-semibold uppercase text-white bg-[var(--navy)] px-3 py-1 rounded">
                {listing.property_asset.type}
              </span>
              {finish && <Badge variant="gold">{finish}</Badge>}
            </div>

            <h1 className="mb-3 text-4xl font-extrabold tracking-tight text-[var(--navy)]">
              {price} <span className="text-lg font-bold text-slate-400">XAF</span>
            </h1>
            <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="flex items-center gap-1.5 text-lg font-semibold text-slate-800"><NavGpsIcon size={22} />{listing.property_asset.quarter_name}</p>
              {postedDate && (
                <>
                  <span className="hidden text-slate-300 sm:inline" aria-hidden="true">•</span>
                  <p className="text-sm text-slate-500">{t("postedOnFull", { date: postedDate })}</p>
                </>
              )}
            </div>

            {/* The real icon stat row — the same pattern applied to
                PropertyCard, shown here at a larger, detail-page scale. */}
            <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {listing.property_asset.bedrooms !== null && <StatTile icon="🛏" value={listing.property_asset.bedrooms} label={t("bedrooms")} />}
              {listing.property_asset.bathrooms !== null && <StatTile icon="🛁" value={listing.property_asset.bathrooms} label={t("bathrooms")} />}
              {listing.property_asset.living_rooms !== null && listing.property_asset.living_rooms > 0 && (
                <StatTile icon="🛋" value={listing.property_asset.living_rooms} label={t("livingRooms")} />
              )}
              {listing.property_asset.size_sqm && (
                <StatTile icon="📐" value={Number(listing.property_asset.size_sqm).toLocaleString(locale)} label="m²" />
              )}
            </div>

            {listing.property_asset.description && (
              <p className="mb-8 rounded-r-xl border-l-4 border-[var(--gold)] bg-amber-50/60 p-4 text-base leading-relaxed text-slate-700">{listing.property_asset.description}</p>
            )}

            {listing.property_asset.house_style && (
              <div className="mb-6">
                <h2 className={sectionTitle}>{t("propertyDetails")}</h2>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="neutral"><span className="capitalize">{listing.property_asset.house_style.replace(/_/g, " ").toLowerCase()}</span></Badge>
                  {listing.property_asset.has_garage && <Badge variant="neutral">{t("garage")}</Badge>}
                  {listing.property_asset.pets_allowed && <Badge variant="neutral">{t("petsAllowed")}</Badge>}
                </div>
              </div>
            )}

            {/* Real amenities — data that already existed but was
                never actually rendered on this page before now. */}
            {listing.property_asset.amenities.length > 0 && (
              <div className="mb-6">
                <h2 className={sectionTitle}>{t("amenities")}</h2>
                <div className="flex flex-wrap gap-2">
                  {listing.property_asset.amenities.map((a) => <Badge key={a} variant="green">{t(`amenity_${a}`)}</Badge>)}
                </div>
              </div>
            )}

            {listing.property_asset.house_rules.length > 0 && (
              <div className="mb-6">
                <h2 className={sectionTitle}>{t("houseRules")}</h2>
                <div className="flex flex-wrap gap-2">
                  {listing.property_asset.house_rules.map((r) => <Badge key={r} variant="neutral">{t(`rule_${r}`)}</Badge>)}
                </div>
              </div>
            )}

            {listing.property_asset.nearby_facility_names.length > 0 && (
              <div className="mb-6">
                <h2 className={sectionTitle}>{t("nearbyFacilities")}</h2>
                <div className="flex flex-wrap gap-2">
                  {listing.property_asset.nearby_facility_names.map((f) => <Badge key={f} variant="neutral">{f}</Badge>)}
                </div>
              </div>
            )}

            {/* Real conditions/rules — the ListingCondition feature,
                fully built since an early prompt but never reachable
                until this session; shown here for the first time. */}
            {conditions.length > 0 && (
              <div className="mb-6">
                <h2 className={sectionTitle}>{t("conditions")}</h2>
                {conditions.map((c) => (
                  <div key={c.id} className="text-sm text-gray-700 bg-gray-50 rounded-lg p-3 mb-2">
                    {typeof c.structured_conditions.min_lease_months === "number" && (
                      <p>{t("minLeaseMonths", { count: c.structured_conditions.min_lease_months as number })}</p>
                    )}
                    {c.structured_conditions.deposit_required === true && <p>{t("depositRequiredNote")}</p>}
                    {c.free_text_clause && <p className="italic">{c.free_text_clause}</p>}
                  </div>
                ))}
              </div>
            )}

            {listing.property_asset.latitude && listing.property_asset.longitude && (
              <div className="mb-6">
                <h2 className={sectionTitle}>{t("locationOnMap")}</h2>
                <PropertyMap
                  latitude={Number(listing.property_asset.latitude)}
                  longitude={Number(listing.property_asset.longitude)}
                  label={`${listing.property_asset.type} — ${listing.property_asset.quarter_name}`}
                />
              </div>
            )}

            <OwnerMediaManager
              endpoint="listings"
              assetId={listing.id}
              ownerId={listing.lister_id}
              media={listing.photos || []}
              folder="listings"
            />
          </div>

          {/* Sticky sidebar — the lister card and real actions stay
              visible while scrolling through the details, the exact
              pattern every major listing page uses so the contact
              action is never more than a glance away. */}
          <div className="lg:sticky lg:top-4 lg:self-start">
            <ListingOwnerActions listingId={listing.id} listerId={listing.lister_id} expiresAt={listing.expires_at} />
            <div className={`mb-4 rounded-2xl p-5 ${listing.lister_role === "OWNER" ? "bg-green-50" : "bg-[var(--gold)]/10"}`}>
              <span className={`inline-block rounded-full px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide ${listing.lister_role === "OWNER" ? "bg-green-100 text-green-800" : "bg-[var(--gold)]/30 text-[#8A6D14]"}`}>
                {t(listerRoleLabelKey(listing.lister_role, listing.listing_type))}
              </span>
              <p className="mt-2 text-lg font-bold leading-tight text-[var(--navy)]">
                {listing.lister_role === "AGENT" || listing.lister_role === "AGENCY" ? (
                  <Link href={`/agents/${listing.lister_id}`} className="hover:text-[var(--gold)]">{listing.lister_display_name}</Link>
                ) : (
                  listing.lister_display_name
                )}
              </p>
              {listing.lister_agency_name && <p className="mt-0.5 text-sm text-slate-500">{listing.lister_agency_name}</p>}
              <Link
                href={{ pathname: "/feed/create", query: { listing_id: listing.id } }}
                className="mt-3 inline-flex items-center rounded-full border border-[var(--navy)]/20 bg-white/70 px-3 py-1 text-xs font-semibold text-[var(--navy)] transition-colors hover:border-[var(--gold)] hover:text-[var(--gold)]"
              >
                {t("shareOnSocial")}
              </Link>
              <div className="mt-4 border-t border-black/10 pt-4">
                <RateAndReport subjectUserId={listing.lister_id} />
                <div className="mt-3">
                  <ReportContentButton kind="listing" id={listing.id} ownerId={listing.lister_id} />
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <EscrowBookingButton
                listingId={listing.id}
                title={`${listing.property_asset.type} in ${listing.property_asset.quarter_name}`}
                quarterName={listing.property_asset.quarter_name}
                priceXaf={listing.price_xaf}
                listingType={listing.listing_type}
              />
              <ContactListingButton listerId={listing.lister_id} />
              <JoinWaitlistButton listingId={listing.id} />
              <ShareButton
                variant="detail"
                title={listing.property_asset.type.toLowerCase()}
                location={listing.property_asset.quarter_name}
                price={price}
                path={`/listing/${listing.id}`}
              />
              <div className="flex gap-3">
                <FavoriteButton listingId={listing.id} variant="detail" />
                <CompareButton listingId={listing.id} />
              </div>
            </div>
          </div>
        </div>

        <SimilarListings
          excludeId={listing.id} quarterId={listing.property_asset.quarter}
          propertyType={listing.property_asset.type} listingType={listing.listing_type}
        />
      </div>
    </main>
  );
}
