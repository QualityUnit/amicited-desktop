const linkedinCreativeImage =
  /^https:\/\/media[.]licdn[.]com\/dms\/image\/v2\/[A-Za-z0-9_-]{1,64}\/(?:image-shrink_[0-9]{2,4}(?:_[0-9]{2,4})?|feedshare-shrink_[0-9]{2,4}|feedshare-image-high-res|videocover-high|article-cover_image-shrink_[0-9]{2,4}_[0-9]{2,4})\/[A-Za-z0-9_-]{1,64}\/0\/[0-9]{13}(?:\/[A-Za-z0-9_-]{1,128})?[?]e=[0-9]{10}&v=beta&t=[A-Za-z0-9_-]{43}$/u;

const metaImageHost =
  /^(?:scontent[.][a-z0-9-]{1,40}[.]fna[.]fbcdn[.]net|scontent(?:-[a-z0-9-]{1,40})?[.]xx[.]fbcdn[.]net)$/u;
const metaImagePath = /^\/v\/t\d{1,24}[.]\d{1,24}-\d{1,24}\/\d{1,24}_\d{1,24}_\d{1,24}_n[.]jpg$/u;
const metaImageQueryKeys = new Set([
  "stp",
  "_nc_cat",
  "_nc_map",
  "ccb",
  "_nc_sid",
  "_nc_ohc",
  "_nc_oc",
  "_nc_zt",
  "_nc_ht",
  "_nc_gid",
  "_nc_ss",
  "oh",
  "oe",
]);
const pinterestCreativeImage =
  /^https:\/\/i[.]pinimg[.]com\/(?:originals|[0-9]{2,4}x(?:[0-9]{2,4})?)\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{32}[.](?:jpg|png|webp)$/u;

function validMetaImage(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    !metaImageHost.test(url.hostname) ||
    !metaImagePath.test(url.pathname) ||
    !value.startsWith(`https://${url.hostname}${url.pathname}?`)
  )
    return false;
  const query = value.slice(value.indexOf("?") + 1);
  const fields = new Map<string, string>();
  for (const entry of query.split("&")) {
    const pair = /^([a-z_]+)=([A-Za-z0-9._-]{1,512})$/u.exec(entry);
    if (!pair) return false;
    const [, name, data] = pair;
    if (!name || !data || !metaImageQueryKeys.has(name) || fields.has(name)) return false;
    fields.set(name, data);
  }
  return (
    (fields.get("_nc_ht") === url.hostname ||
      fields.get("_nc_ht") + ".fbcdn.net" === url.hostname) &&
    fields.has("oh") &&
    /^[a-fA-F0-9]{8}$/u.test(fields.get("oe") ?? "")
  );
}

export function publicAdCreativeImage(platform: string, value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || /\s/u.test(value)) return null;
  if (platform === "linkedin") return linkedinCreativeImage.test(value) ? value : null;
  if (platform === "meta") return validMetaImage(value) ? value : null;
  if (platform === "pinterest") return pinterestCreativeImage.test(value) ? value : null;
  if (platform === "snapchat") {
    return /^https:\/\/cf-st[.]sc-cdn[.]net\/d\/(?![.]{1,2}$)[A-Za-z0-9._~-]+$/u.test(value)
      ? value
      : null;
  }
  if (platform !== "apple") return null;
  const url = URL.parse(value);
  return url &&
    url.href === value &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    /^is[0-9]+-ssl[.]mzstatic[.]com$/u.test(url.hostname) &&
    url.pathname.startsWith("/image/thumb/") &&
    /^[A-Za-z0-9._~+@!$&(),=/-]+$/u.test(url.pathname) &&
    !url.pathname.endsWith("/") &&
    !/[?#]/u.test(value)
    ? value
    : null;
}
