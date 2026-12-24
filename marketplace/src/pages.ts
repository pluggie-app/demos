/** The CMS pages that drive Loomhaven's landing page and info pages. Paragraphs are split by a blank line. */
export interface PageSeed {
  slug: string;
  title: string;
  layout: "home" | "article";
  description: string;
  body: string;
}

export const PAGES: readonly PageSeed[] = [
  {
    slug: "/",
    title: "Made by hand, found in one place",
    layout: "home",
    description:
      "Loomhaven is a market of independent makers: ceramics, textiles, lighting, stationery and jewellery.",
    body: "Every piece on Loomhaven is made in small batches by an independent maker.\n\nBrowse by maker or material, keep a wishlist, and follow your order from the workshop to your door.",
  },
  {
    slug: "/about",
    title: "About Loomhaven",
    layout: "article",
    description: "How Loomhaven connects independent makers with people who value handmade goods.",
    body: "Loomhaven started with five makers who shared a stall and a courier account.\n\nToday every maker keeps their own prices and their own stock. We handle the shop, the payment and the paperwork so they can stay at the bench.",
  },
  {
    slug: "/shipping",
    title: "Shipping and returns",
    layout: "article",
    description: "Delivery times, costs and how to return an order.",
    body: "Orders ship from the maker within three working days. Shipping is a flat $6.00 per order, and free for members of the Makers' Circle.\n\nIf something is not right, write to us within 30 days through the contact form and we will make it right.",
  },
];
