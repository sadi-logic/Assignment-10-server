import { Types } from "mongoose";
import { connectDB, disconnectDB } from "../config/db.js";
import { env } from "../config/env.js";
import { Category, Listing, User, type ListingCondition } from "../models/index.js";

const defaultCategories = [
  {
    name: "Electronics",
    slug: "electronics",
    description: "Phones, laptops, cameras, audio and gadgets.",
    image: "https://images.unsplash.com/photo-1498049794561-7780e7231661?w=800&q=80",
  },
  {
    name: "Furniture",
    slug: "furniture",
    description: "Sofas, beds, tables, chairs and home office pieces.",
    image: "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=800&q=80",
  },
  {
    name: "Vehicles",
    slug: "vehicles",
    description: "Cars, motorcycles, bicycles and spare parts.",
    image: "https://images.unsplash.com/photo-1494976388531-d1058494cdd8?w=800&q=80",
  },
  {
    name: "Books",
    slug: "books",
    description: "Textbooks, novels, exam prep and magazines.",
    image: "https://images.unsplash.com/photo-1512820790803-83ca734da794?w=800&q=80",
  },
  {
    name: "Fashion",
    slug: "fashion",
    description: "Clothing, shoes, bags, watches and accessories.",
    image: "https://images.unsplash.com/photo-1445205170230-053b83016050?w=800&q=80",
  },
  {
    name: "Home Appliances",
    slug: "home-appliances",
    description: "Fridges, washing machines, ovens, fans and more.",
    image: "https://images.unsplash.com/photo-1556911220-bff31c812dba?w=800&q=80",
  },
  {
    name: "Sports & Outdoor",
    slug: "sports-outdoor",
    description: "Fitness gear, bicycles, camping and outdoor equipment.",
    image: "https://images.unsplash.com/photo-1517649763962-0c623066013b?w=800&q=80",
  },
  {
    name: "Musical Instruments",
    slug: "musical-instruments",
    description: "Guitars, keyboards, drums and audio gear.",
    image: "https://images.unsplash.com/photo-1511379938547-c1f69419868d?w=800&q=80",
  },
];

const unsplash = (id: string) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1200&q=80`;

interface DemoListing {
  title: string;
  description: string;
  images: string[];
  price: number;
  categorySlug: string;
  condition: ListingCondition;
  location: string;
  isFeatured: boolean;
  views: number;
  daysAgo: number;
}

const demoListings: DemoListing[] = [
  {
    title: "Mid-century teal 3-seater sofa",
    description:
      "Comfortable three-seater in a deep teal weave, bought from a local studio in 2022. Solid wood legs, no tears or stains, and the cushions still hold their shape. Moving abroad, so it needs a new living room.",
    images: [unsplash("1555041469-a586c61ea9bc")],
    price: 18500,
    categorySlug: "furniture",
    condition: "used",
    location: "Dhanmondi, Dhaka",
    isFeatured: true,
    views: 412,
    daysAgo: 1,
  },
  {
    title: "Sony WH-1000XM4 noise-cancelling headphones",
    description:
      "Picked up last year and barely used — comes with the original case, charging cable and 3.5mm cord. Noise cancelling and battery are in perfect working order. Selling because I switched to earbuds for commuting.",
    images: [unsplash("1505740420928-5e560c06d30e")],
    price: 9200,
    categorySlug: "electronics",
    condition: "like-new",
    location: "Gulshan, Dhaka",
    isFeatured: true,
    views: 356,
    daysAgo: 2,
  },
  {
    title: "MacBook Air M1 (2020) — 8GB / 256GB",
    description:
      "Battery health 89%, 120 cycles and no dents or scratches. Fresh macOS install, includes the original 30W charger and box. Great for students, writers and light editing. Happy to demo it before you pay.",
    images: [unsplash("1517336714731-489689fd1ca8")],
    price: 68000,
    categorySlug: "electronics",
    condition: "used",
    location: "Banani, Dhaka",
    isFeatured: true,
    views: 520,
    daysAgo: 3,
  },
  {
    title: "Classic steel road bicycle — 54cm frame",
    description:
      "Lightweight steel frame with new tyres, brake pads and a fresh tune-up from a local workshop. Rides smoothly on city roads and suits riders around 5'7\" to 5'11\". Includes a bottle cage and rear rack.",
    images: [unsplash("1485965120184-e220f721d03e")],
    price: 14500,
    categorySlug: "sports-outdoor",
    condition: "used",
    location: "Uttara, Dhaka",
    isFeatured: true,
    views: 287,
    daysAgo: 4,
  },
  {
    title: "Fender-style electric guitar with practice amp",
    description:
      "Sunburst electric guitar with a smooth maple neck, plus a 10W practice amp and cable. Frets are clean, electronics are noise-free and it holds tune well. Ideal first electric for a student.",
    images: [unsplash("1510915361894-db8b60106cb1")],
    price: 21000,
    categorySlug: "musical-instruments",
    condition: "like-new",
    location: "Mohammadpur, Dhaka",
    isFeatured: false,
    views: 164,
    daysAgo: 5,
  },
  {
    title: "Solid sheesham study desk",
    description:
      "Sturdy sheesham wood desk, 4 feet wide with two drawers and a cable cut-out. A few light scratches on the top that polish out easily. Perfect for a home office or exam prep corner.",
    images: [unsplash("1592078615290-033ee584e267")],
    price: 7800,
    categorySlug: "furniture",
    condition: "used",
    location: "Mirpur, Dhaka",
    isFeatured: false,
    views: 98,
    daysAgo: 6,
  },
  {
    title: "CSS / PMS complete textbook set",
    description:
      "Twelve-book set covering English, General Knowledge, Bangladesh Affairs and Current Affairs for CSS and PMS preparation. Neat highlights in two books, otherwise clean. Sold as a full set only.",
    images: [unsplash("1512820790803-83ca734da794")],
    price: 2400,
    categorySlug: "books",
    condition: "used",
    location: "Nilkhet, Dhaka",
    isFeatured: false,
    views: 73,
    daysAgo: 7,
  },
  {
    title: "Leather biker jacket — size M",
    description:
      "Genuine leather jacket in classic black with a quilted lining and sturdy YKK zips. Worn twice, no scuffs or loose stitching. Fits a medium build; measurements shared on request.",
    images: [unsplash("1551028719-00167b16eac5")],
    price: 4500,
    categorySlug: "fashion",
    condition: "like-new",
    location: "Bashundhara, Dhaka",
    isFeatured: false,
    views: 112,
    daysAgo: 8,
  },
  {
    title: "Canon DSLR with 18–55mm kit lens",
    description:
      "Well-maintained DSLR with an 18–55mm stabilised lens, two batteries, charger and a 32GB card. Shutter count under 12,000. Sensor was cleaned last month — sample photos can be sent on request.",
    images: [unsplash("1516035069371-29a1b244cc32")],
    price: 32000,
    categorySlug: "electronics",
    condition: "used",
    location: "Agrabad, Chattogram",
    isFeatured: false,
    views: 201,
    daysAgo: 9,
  },
  {
    title: "Double-door refrigerator — 2021 model",
    description:
      "356-litre frost-free double-door fridge in excellent condition. Cooling is strong, no gas refills needed, and the shelves are intact. Selling because we upsized the kitchen. Buyer arranges pickup.",
    images: [unsplash("1556911220-bff31c812dba")],
    price: 38000,
    categorySlug: "home-appliances",
    condition: "used",
    location: "Zindabazar, Sylhet",
    isFeatured: false,
    views: 87,
    daysAgo: 10,
  },
  {
    title: "Adjustable dumbbell set — 20kg pair",
    description:
      "Pair of adjustable dumbbells with plates and lock collars, up to 20kg each. Plates have been wiped clean and all threads lock tight. Great for a home gym without taking up much floor space.",
    images: [unsplash("1571019613454-1cb2f99b2d8b")],
    price: 6500,
    categorySlug: "sports-outdoor",
    condition: "like-new",
    location: "Sonadanga, Khulna",
    isFeatured: false,
    views: 64,
    daysAgo: 11,
  },
  {
    title: "Fully automatic washing machine — 7kg",
    description:
      "Seven-kilogram front-load washing machine, regularly serviced and working perfectly. Comes with the inlet pipe and manual. Small scratch on the side panel, cosmetic only. Pickup from ground floor.",
    images: [unsplash("1546868871-7041f2a55e12")],
    price: 24000,
    categorySlug: "home-appliances",
    condition: "used",
    location: "Boalia, Rajshahi",
    isFeatured: false,
    views: 58,
    daysAgo: 12,
  },
];

/* ------------------------------------------------------------------ */
/* Demo accounts                                                       */
/* ------------------------------------------------------------------ */

const DEMO_SELLER = {
  name: "Nusrat Jahan",
  email: process.env.SEED_SELLER_EMAIL || "seller@bechedaw.test",
  password: process.env.SEED_SELLER_PASSWORD || "BechedawSeller1",
  role: "seller" as const,
};

const DEMO_BUYER = {
  name: "Rafi Ahmed",
  email: process.env.SEED_BUYER_EMAIL || "buyer@bechedaw.test",
  password: process.env.SEED_BUYER_PASSWORD || "BechedawBuyer1",
  role: "user" as const,
};

/**
 * Creates a demo account through BetterAuth's sign-up endpoint so the stored
 * password hash, accounts row and JWT plugin stay in sync (the email/password
 * hashing belongs to BetterAuth, not to this seed script).
 */
async function ensureAccount(input: {
  name: string;
  email: string;
  password: string;
  role: "user" | "seller";
}): Promise<{ id: Types.ObjectId; created: boolean }> {
  const email = input.email.trim().toLowerCase();
  const existing = await User.findOne({ email }).select("_id").lean();
  if (existing) return { id: existing._id, created: false };

  const url = `${env.BETTER_AUTH_URL.replace(/\/+$/, "")}/api/auth/sign-up/email`;
  let response: Awaited<ReturnType<typeof fetch>>;

  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        // BetterAuth requires a trusted Origin header even for server-to-server calls.
        Origin: env.BETTER_AUTH_URL.replace(/\/+$/, ""),
      },
      body: JSON.stringify({
        name: input.name,
        email,
        password: input.password,
        role: input.role,
      }),
    });
  } catch {
    throw new Error(
      `Could not reach ${url}. Start the Next.js client (npm run dev) so BetterAuth can create the demo accounts, then re-run the seed.`
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `BetterAuth sign-up failed for ${email} (${response.status}): ${text.slice(0, 240)}`
    );
  }

  const user = await User.findOne({ email }).select("_id").lean();
  if (!user) {
    throw new Error(`BetterAuth accepted ${email} but the account was not found in MongoDB.`);
  }
  return { id: user._id, created: true };
}

async function seed() {
  await connectDB();

  // 1. Categories -----------------------------------------------------
  const categoryResult = await Category.bulkWrite(
    defaultCategories.map((category) => ({
      updateOne: {
        filter: { slug: category.slug },
        update: { $setOnInsert: { ...category, isActive: true } },
        upsert: true,
      },
    }))
  );

  const categories = await Category.find({}, { _id: 1, slug: 1 }).lean();
  const categoryBySlug = new Map(categories.map((category) => [category.slug, category._id]));

  // 2. Accounts (admin + demo seller + demo buyer) --------------------
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    console.log("[seed] ADMIN_EMAIL / ADMIN_PASSWORD not set — skipping admin account.");
  } else {
    const admin = await ensureAccount({
      name: env.ADMIN_NAME,
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      role: "user",
    });
    await User.updateOne(
      { _id: admin.id },
      { $set: { role: "admin", isBanned: false }, $unset: { sellerStatus: "" } }
    );
    console.log(`[seed] Admin: ${env.ADMIN_EMAIL} (${admin.created ? "created" : "already existed"})`);
  }

  const seller = await ensureAccount(DEMO_SELLER);
  await User.updateOne(
    { _id: seller.id },
    {
      $set: {
        role: "seller",
        sellerStatus: "approved",
        isBanned: false,
        businessName: "Nusrat's Preloved Corner",
        businessDescription:
          "Gently used furniture, electronics and home goods from a smoke-free home in Dhanmondi.",
      },
    }
  );
  console.log(`[seed] Demo seller: ${DEMO_SELLER.email} (${seller.created ? "created" : "already existed"})`);

  const buyer = await ensureAccount(DEMO_BUYER);
  await User.updateOne({ _id: buyer.id }, { $set: { role: "user", isBanned: false } });
  console.log(`[seed] Demo buyer: ${DEMO_BUYER.email} (${buyer.created ? "created" : "already existed"})`);

  // 3. Listings -------------------------------------------------------
  let insertedListings = 0;
  const now = Date.now();

  for (const item of demoListings) {
    const categoryId = categoryBySlug.get(item.categorySlug);
    if (!categoryId) {
      console.warn(`[seed] Skipping "${item.title}" — unknown category "${item.categorySlug}"`);
      continue;
    }

    const result = await Listing.updateOne(
      { title: item.title },
      {
        $setOnInsert: {
          title: item.title,
          description: item.description,
          images: item.images,
          price: item.price,
          categoryId,
          condition: item.condition,
          location: item.location,
          sellerId: seller.id,
          status: "approved",
          isFeatured: item.isFeatured,
          views: item.views,
          rejectionReason: "",
          createdAt: new Date(now - item.daysAgo * 24 * 60 * 60 * 1000),
        },
      },
      { upsert: true }
    );
    insertedListings += result.upsertedCount;
  }

  console.log(
    `[seed] Categories: ${categories.length} total (${categoryResult.upsertedCount} new)`
  );
  console.log(
    `[seed] Listings: ${demoListings.length} total (${insertedListings} new, ${demoListings.filter((item) => item.isFeatured).length} featured)`
  );

  await disconnectDB();
}

seed().catch((error) => {
  console.error("[seed] Failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
