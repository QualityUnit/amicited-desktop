import { publicAdCreativeImage } from "@amicited/cloud-client/adLibrary";
import { isAdAccessDenied } from "./AdBrowser.ts";
import {
  ad,
  bookingOperation,
  bookingQuery,
  dateField,
  day,
  domainInfo,
  field,
  incomplete,
  json,
  landingHost,
  markets,
  matchesHost,
  matchesName,
  origins,
  parseHttps,
  paths,
  pinId,
  record,
  rows,
  target,
  uuid,
  words,
  type ProviderRequest,
} from "./AdProviderData.ts";
import type { AdRecord } from "./WorkerProtocol.ts";

const appleApps = [
  { id: 401626263, domain: "airbnb.com", name: "Airbnb, Inc." },
  { id: 367003839, domain: "booking.com", name: "Booking.com" },
];
const company =
  /\b(?:inc|llc|ltd|limited|corp|corporation|gmbh|company|plc|sarl|sas|b v|n v|s a|ab|oy|pte|pty|co|group)\b/u;

function positiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export async function apple(
  request: ProviderRequest,
  term: string,
  domain: string | null,
  country?: string,
) {
  const known = appleApps.filter((app) =>
    domain ? matchesHost(app.domain, domain) : matchesName(app.name, term),
  );
  let entities = known.map((app) => ({ kind: "APP", id: app.id }));
  if (!entities.length) {
    if (domain) return incomplete();
    const response = await json(
      request,
      target(origins.apple, paths.appleEntities, { name: term, limit: "5" }),
    );
    const candidates = rows(response.data);
    entities = candidates.slice(0, 5).flatMap((row) => {
      const name = field(row.name);
      return (row.type === "APP" || row.type === "DEVELOPER") &&
        positiveId(row.id) &&
        row.id < 1e15 &&
        matchesName(name, term) &&
        (row.type === "APP" || company.test(words(name)))
        ? [{ kind: row.type, id: row.id }]
        : [];
    });
    if (candidates.length && !entities.length) return incomplete();
  }
  const distinct = [
    ...new Map(entities.map((entity) => [`${entity.kind}:${entity.id}`, entity])).values(),
  ].slice(0, 2);
  const reports = await Promise.all(
    distinct.map(async ({ kind, id }) => {
      const response = await json(
        request,
        target(origins.apple, paths.appleAds, {
          ql: `type==${kind};id==${id};countryOrRegion=in=(${country ?? markets});datePreset==LAST_90_DAYS`,
          limit: "8",
        }),
      );
      const source = rows(response.data);
      const ads = source.slice(0, 8).flatMap((row) => {
        const app = appleApps.find((candidate) => candidate.id === row.appId);
        const adId = field(row.adId, 128);
        const advertiser = field(row.developerName);
        const title = field(row.appName);
        if (
          (country !== undefined && row.countryOrRegion !== country) ||
          row[kind === "APP" ? "appId" : "developerId"] !== id ||
          !positiveId(row.appId) ||
          !title ||
          !advertiser ||
          !/^(?:[0-9a-f]{24,64}|[0-9]{1,20})$/.test(adId) ||
          !(
            (app && matchesName(app.name, advertiser)) ||
            (company.test(words(advertiser)) && company.test(words(field(row.legalName))))
          ) ||
          (domain
            ? !matchesHost(app?.domain ?? null, domain)
            : !matchesName(advertiser, term) && !matchesName(title, term))
        )
          return [];
        const banner = record(row.adBanner);
        const assets: unknown[] = Array.isArray(row.adAssets)
          ? row.adAssets.slice(0, 8).map((asset) => record(asset)?.pictureUrl)
          : [];
        return [
          ad({
            platform: "apple",
            ad_id: adId,
            advertiser,
            title,
            domain: app?.domain ?? null,
            format: field(row.format, 64) || "App Store ad",
            text: field(banner?.subtitle, 120) || null,
            country: field(row.countryOrRegion, 64) || null,
            first_seen: dateField(row.firstImpressionDate),
            last_seen: dateField(row.lastImpressionDate),
            image_url:
              [...assets, banner?.iconPictureUrl]
                .map((value) => publicAdCreativeImage("apple", value))
                .find(Boolean) ?? null,
            source_url: target(origins.apple, `/ad-repository-ads/${adId}`),
          }),
        ];
      });
      return source.length && !ads.length ? incomplete() : ads;
    }),
  );
  return reports.flat();
}

function snapImage(value: unknown) {
  const url = parseHttps(value);
  if (
    !url ||
    url.hostname !== "cf-st.sc-cdn.net" ||
    !/^\/d\/[A-Za-z0-9._~-]+$/.test(url.pathname) ||
    url.hash ||
    typeof value !== "string" ||
    !value.startsWith(`https://cf-st.sc-cdn.net${url.pathname}`)
  )
    return null;
  return publicAdCreativeImage("snapchat", `${url.origin}${url.pathname}`);
}

export async function snapchat(request: ProviderRequest, term: string, domain: string | null) {
  const label = domain ? domainInfo(domain)?.domainWithoutSuffix : null;
  const name = label ? label[0]!.toUpperCase() + label.slice(1) : term;
  const response = await json(request, target(origins.snapchat, paths.snapchat), {
    paying_advertiser_name: name,
  });
  if (response.request_status !== "SUCCESS") return incomplete();
  const previews = rows(response.ad_previews);
  const ads = previews.flatMap((preview) => {
    const row = record(preview.ad_preview);
    if (preview.sub_request_status !== "SUCCESS" || !row) return [];
    const advertiser = field(row.paying_advertiser_name);
    const id = field(row.id);
    const host = landingHost(record(row.web_view_properties)?.url);
    if (!uuid.test(id) || !matchesName(advertiser, name) || (domain && !matchesHost(host, domain)))
      return [];
    const media = field(row.top_snap_media_type);
    const format = ["IMAGE", "VIDEO", "DYNAMIC"].includes(media) ? media.toLowerCase() : "ad";
    const brand = field(row.brand_name, 120) || advertiser.slice(0, 120);
    const end = dateField(row.end_date);
    const markets = Object.entries(record(row.impressions_map) ?? {}).filter(
      ([key, count]) => /^[a-z]{2}$/.test(key) && positiveId(count),
    );
    return [
      ad({
        platform: "snapchat",
        ad_id: id.toLowerCase(),
        advertiser,
        domain: host,
        title:
          field(row.headline, 120) || `${brand} Snapchat ${format}${format === "ad" ? "" : " ad"}`,
        format,
        country: markets.length === 1 ? markets[0]![0].toUpperCase() : null,
        first_seen: dateField(row.start_date),
        last_seen: end && end <= day() ? end : null,
        source_url: target("https://adsgallery.snap.com", "/", { adId: id.toLowerCase() }),
        image_url: media === "IMAGE" ? snapImage(row.top_snap_media_download_link) : null,
      }),
    ];
  });
  return !ads.length && (domain || previews.length || record(response.paging)?.next_link)
    ? incomplete()
    : ads;
}

async function microsoftRows(
  request: ProviderRequest,
  path: string,
  params: Record<string, string>,
) {
  const response = await json(request, target(origins.microsoft, path, params));
  const values = rows(response.value);
  const count = response["@odata.count"];
  if (
    typeof count !== "number" ||
    !Number.isSafeInteger(count) ||
    count < values.length ||
    (count > 0 && !values.length)
  )
    return incomplete();
  return { values, count };
}

function microsoftAd(row: Record<string, unknown>, host: string | null) {
  if (!positiveId(row.AdId) || !field(row.AdvertiserName)) return [];
  const advertiser = field(row.AdvertiserName);
  const description = field(row.Description, 1024);
  const destination = landingHost(row.DestinationUrl);
  if (host && !matchesHost(destination, host)) return [];
  return [
    ad({
      platform: "microsoft",
      ad_id: String(row.AdId),
      advertiser,
      domain: destination,
      title: field(row.Title) || description.slice(0, 256) || advertiser,
      text: description || null,
      format: "Microsoft ad",
      source_url: target(origins.microsoft, `${paths.microsoftAds}/${row.AdId}`),
    }),
  ];
}

export async function microsoft(request: ProviderRequest, term: string, domain: string | null) {
  if (domain) {
    const { values } = await microsoftRows(request, paths.microsoftAds, {
      searchText: domain,
      top: "12",
    });
    const ads = values.slice(0, 12).flatMap((row) => microsoftAd(row, domain));
    return ads.length ? ads : incomplete();
  }
  const advertisers = await microsoftRows(request, paths.microsoftAdvertisers, {
    searchText: term,
    top: "3",
  }).catch((error: unknown) => {
    if (isAdAccessDenied(error)) throw error;
    return undefined;
  });
  const accounts = [
    ...new Set(
      (advertisers?.values ?? [])
        .slice(0, 3)
        .flatMap((row) =>
          positiveId(row.AdvertiserId) && matchesName(field(row.AdvertiserName), term)
            ? [row.AdvertiserId]
            : [],
        ),
    ),
  ];
  const combined: ReturnType<typeof microsoftAd> = [];
  for (const id of accounts) {
    try {
      const { values } = await microsoftRows(request, paths.microsoftAds, {
        advertiserId: String(id),
        top: "12",
      });
      combined.push(
        ...values
          .slice(0, 12)
          .flatMap((row) =>
            row.AdvertiserId === id && matchesName(field(row.AdvertiserName), term)
              ? microsoftAd(row, null)
              : [],
          ),
      );
    } catch (error) {
      if (isAdAccessDenied(error)) {
        if (combined.length) return combined;
        throw error;
      }
    }
  }
  if (combined.length) return combined;
  const { count, values } = await microsoftRows(request, paths.microsoftAds, {
    searchText: term,
    top: "12",
  });
  const keywords = values
    .slice(0, 12)
    .flatMap((row) =>
      [field(row.Title), field(row.Description, 1024), field(row.AdvertiserName)].some((value) =>
        matchesName(value, term),
      )
        ? microsoftAd(row, null)
        : [],
    );
  return count && !keywords.length ? incomplete() : keywords;
}

async function pinterestData(
  request: ProviderRequest,
  path: string,
  params?: Record<string, string>,
) {
  const response = await json(request, target(origins.pinterest, path, params));
  return response.status === "success" ? (record(response.data) ?? incomplete()) : incomplete();
}

export async function pinterest(
  request: ProviderRequest,
  term: string,
  domain: string | null,
  country?: string,
) {
  if (domain) return incomplete();
  const market = country ?? "FR";
  const marketNames = new Set([
    market,
    new Intl.DisplayNames("en", { type: "region" }).of(market),
    ...(market === "CZ" ? ["Czech Republic"] : []),
  ]);
  const listing = await pinterestData(request, paths.pinterest, {
    country: market,
    start_date: day(-29),
    end_date: day(),
    advertiser_name: term,
    page_size: "4",
  });
  const metadata = listing.pin_ids_with_metadata;
  const ids =
    listing.pin_ids ??
    (Array.isArray(metadata) ? metadata.map((row) => record(row)?.pin_id) : null);
  if (
    !Array.isArray(ids) ||
    !ids.every((id): id is string => typeof id === "string" && pinId.test(id))
  )
    return incomplete();
  const verified = await Promise.all(
    [...new Set(ids)].slice(0, 4).map(async (id) => {
      const data = await pinterestData(request, `${paths.pinterest}/${id}`);
      const details = record(data.ad_details);
      const creative = record(details?.pin_data);
      if (!creative || !details || !Array.isArray(details.advertiser_names)) return null;
      const advertiser = details.advertiser_names
        .map((name) => field(name))
        .find((name) => matchesName(name, term));
      if (!advertiser) return null;
      const text = field(creative.details, 1024);
      if (
        !Array.isArray(details.countries) ||
        !details.countries.some((value) => typeof value === "string" && marketNames.has(value))
      )
        return null;
      return ad({
        platform: "pinterest",
        ad_id: id,
        advertiser,
        title: field(creative.title) || text.slice(0, 256) || advertiser,
        text: text || null,
        country: market,
        image_url: publicAdCreativeImage("pinterest", creative.image_link),
        format: creative.video_link ? "Video" : creative.image_link ? "Image" : "Pinterest ad",
        first_seen: dateField(details.start_date),
        last_seen: dateField(details.end_date),
        source_url: target("https://ads.pinterest.com", `/ads-repository/${id}/`),
      });
    }),
  );
  const ads = verified.filter((entry): entry is AdRecord => entry !== null);
  return ids.length && !ads.length ? incomplete() : ads;
}

export async function booking(request: ProviderRequest, term: string, domain: string | null) {
  if (domain) return incomplete();
  const dateFrom = day(-30);
  const dateTo = day(-1);
  const reports = await Promise.all(
    ["legalEntity", "adName"].map(async (fieldName) => {
      const response = await json(request, target(origins.booking, paths.booking), {
        query: bookingQuery,
        operationName: bookingOperation,
        variables: { input: { dateFrom, dateTo, page: 1, [fieldName]: term } },
      });
      const report = record(record(response.data)?.searchAdvertisement);
      if (!report || response.errors) return incomplete();
      const entries = rows(report.items);
      const count = report.resultsCount;
      if (
        typeof count !== "number" ||
        !Number.isSafeInteger(count) ||
        count < entries.length ||
        (count && !entries.length)
      )
        return incomplete();
      const verified = entries.slice(0, 100).flatMap((row) => {
        const id = field(row.id);
        const title = field(row.adName);
        const advertiser = field(row.legalEntity);
        if (
          !uuid.test(id) ||
          !title ||
          !advertiser ||
          !`${words(field(row[fieldName]))} `.startsWith(`${words(term)} `)
        )
          return [];
        const bookingOrigin = "https://www.booking.com";
        const bookingPath = "/ad-repository/search.html";
        const range = { date_from: dateFrom, date_to: dateTo, page: "1" };
        const source = target(bookingOrigin, bookingPath, {
          ...range,
          ad_name: title,
          legal_entity: advertiser,
        });
        const sourceUrl =
          source.length <= 2048
            ? source
            : target(bookingOrigin, bookingPath, {
                ...range,
                [fieldName === "adName" ? "ad_name" : "legal_entity"]: term,
              });
        return [
          ad({
            platform: "booking",
            ad_id: id,
            advertiser,
            title,
            format: "Booking.com ad",
            first_seen: dateField(row.dateStarted),
            last_seen: dateField(row.dateLastShown),
            source_url: sourceUrl,
          }),
        ];
      });
      return entries.length && !verified.length ? incomplete() : verified;
    }),
  );
  return reports.flat().slice(0, 12);
}
