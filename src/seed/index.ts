import { connectDB, disconnectDB } from "../config/db.js";
import { Category } from "../models/index.js";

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

async function seed() {
  await connectDB();

  const result = await Category.bulkWrite(
    defaultCategories.map((category) => ({
      updateOne: {
        filter: { slug: category.slug },
        update: { $setOnInsert: { ...category, isActive: true } },
        upsert: true,
      },
    }))
  );

  console.log(
    `[seed] Categories upserted: ${result.upsertedCount} inserted, ${result.modifiedCount} modified`
  );

  await disconnectDB();
}

seed().catch((error) => {
  console.error("[seed] Failed:", error);
  process.exit(1);
});
