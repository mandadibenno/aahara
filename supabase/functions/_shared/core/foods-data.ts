// Reference food table: Indian / South Indian ingredients and common dishes.
//
// Ingredient values per 100 g (or 100 ml) edible portion are approximations
// from the Indian Food Composition Tables (IFCT 2017, ICMR-NIN) and USDA
// FoodData Central. "Recipe estimate" rows are standard home recipes and are
// less precise. Carbohydrate excludes fibre. Pieces ("pc") are per piece.
//
// This file is the single source of truth: `npm run gen:seed` turns it into
// supabase/seed.sql so the database and the code always agree.

import type { DietTag, FoodCategory, FoodLike, FoodUnit } from "./nutrition.ts";
import { kcalOf } from "./nutrition.ts";

export interface FoodSeed extends FoodLike {
  kcal: number;
  aliases: string[];
  source: string;
  kind: "ingredient" | "dish";
  diet: DietTag;
  allergens: string[];
}

interface Extra {
  g?: number; // grams per piece
  cf?: number; // raw → cooked weight factor
  src?: string;
  diet?: DietTag;
  al?: string[];
  aka?: string[];
}

type Row = [key: string, name: string, cat: FoodCategory, unit: FoodUnit, p: number, c: number, f: number, fib: number, extra?: Extra];

const W = ["wheat", "gluten"];
const M = ["milk"];
const RECIPE = "Recipe estimate";

const ROWS: Row[] = [
  // Grains and millets (raw unless stated)
  ["rice_raw", "Rice, white (sona masoori), raw", "grain", "g", 7.9, 78.2, 0.5, 2.8, { cf: 3, aka: ["rice", "biyyam", "chawal"] }],
  ["rice_brown", "Brown rice, raw", "grain", "g", 7.5, 72.6, 2.7, 3.6, { cf: 3 }],
  ["rice_cooked", "Rice, white, cooked", "grain", "g", 2.6, 26.1, 0.2, 0.9, { src: RECIPE, aka: ["annam", "plain rice"] }],
  ["idli_rice", "Idli / dosa rice, raw", "grain", "g", 7.9, 78.2, 0.5, 2.8, { cf: 3 }],
  ["atta", "Whole-wheat atta", "grain", "g", 10.6, 64.2, 1.5, 11.4, { al: W, aka: ["wheat flour", "godhuma pindi"] }],
  ["maida", "Maida (refined wheat flour)", "grain", "g", 10.3, 73.6, 1.0, 2.7, { al: W }],
  ["rava", "Bombay rava (semolina)", "grain", "g", 11.5, 69.0, 1.0, 3.9, { al: W, aka: ["sooji", "upma rava"] }],
  ["broken_wheat", "Broken wheat (dalia), raw", "grain", "g", 12.3, 63.4, 1.3, 12.5, { al: W, aka: ["godhuma rava"] }],
  ["vermicelli", "Semiya (wheat vermicelli), raw", "grain", "g", 11.0, 73.0, 1.5, 3.0, { al: W }],
  ["poha", "Poha (atukulu), thick", "grain", "g", 7.0, 74.0, 1.2, 3.0, { aka: ["atukulu", "flattened rice"] }],
  ["oats", "Rolled oats", "grain", "g", 13.2, 57.6, 6.5, 10.1],
  ["jowar", "Jowar flour", "millet", "g", 10.0, 67.7, 1.7, 10.2, { aka: ["jonna pindi", "sorghum"] }],
  ["ragi", "Ragi flour", "millet", "g", 7.2, 66.8, 1.9, 11.2, { aka: ["finger millet", "ragi pindi"] }],
  ["bajra", "Bajra flour", "millet", "g", 11.0, 61.8, 5.4, 11.5, { aka: ["sajjalu", "pearl millet"] }],
  ["foxtail_millet", "Foxtail millet (korralu), raw", "millet", "g", 12.3, 60.1, 4.3, 6.7, { cf: 3, aka: ["korra"] }],
  ["little_millet", "Little millet (samalu), raw", "millet", "g", 8.9, 65.5, 2.6, 6.4, { cf: 3 }],
  ["bread_ww", "Whole-wheat bread", "grain", "pc", 3.5, 10.4, 1.0, 1.7, { g: 28, al: W, aka: ["brown bread slice"] }],
  ["bread_white", "White bread", "grain", "pc", 2.2, 12.3, 0.8, 0.6, { g: 25, al: W }],
  ["idli", "Idli", "grain", "pc", 1.9, 11.5, 0.13, 0.66, { g: 45, src: RECIPE }],
  ["dosa", "Dosa, plain (oil separate)", "grain", "pc", 3.3, 20.1, 0.22, 1.15, { g: 60, src: RECIPE }],
  ["phulka", "Phulka / chapati, no ghee", "grain", "pc", 2.65, 16.05, 0.38, 2.85, { g: 35, src: RECIPE, al: W, aka: ["roti", "chapati"] }],
  ["chapati_oil", "Chapati with ½ tsp oil", "grain", "pc", 3.18, 19.26, 2.95, 3.42, { g: 42, src: RECIPE, al: W }],
  ["jowar_roti", "Jonna rotte (jowar roti)", "millet", "pc", 3.5, 23.7, 0.6, 3.57, { g: 45, src: RECIPE, aka: ["jowar roti", "bhakri"] }],
  ["ragi_mudde", "Ragi mudda / sankati", "millet", "pc", 3.6, 33.4, 0.95, 5.6, { g: 150, src: RECIPE, aka: ["ragi ball"] }],

  // Pulses and soy (dry, raw)
  ["toor_dal", "Toor dal (kandi pappu)", "pulse", "g", 21.7, 55.2, 1.5, 9.1, { aka: ["arhar", "kandi pappu"] }],
  ["moong_dal", "Moong dal (pesara pappu)", "pulse", "g", 23.9, 52.5, 1.4, 9.4, { aka: ["pesara pappu"] }],
  ["moong_whole", "Whole green gram (pesalu)", "pulse", "g", 22.5, 47.5, 1.1, 17.0, { aka: ["pesalu", "moong sprouts (dry weight)"] }],
  ["masoor_dal", "Masoor dal (red lentil)", "pulse", "g", 24.4, 52.0, 0.8, 10.4],
  ["urad_dal", "Urad dal (minapa pappu)", "pulse", "g", 23.5, 52.0, 1.6, 8.0],
  ["chana_dal", "Chana dal (senaga pappu)", "pulse", "g", 21.6, 46.7, 5.3, 15.1],
  ["kabuli_chana", "Kabuli chana (white chickpeas), dry", "pulse", "g", 19.5, 48.0, 5.5, 15.0, { aka: ["chole", "chickpeas"] }],
  ["kala_chana", "Black chana (nalla senagalu), dry", "pulse", "g", 18.8, 39.6, 5.1, 25.2],
  ["rajma", "Rajma (kidney beans), dry", "pulse", "g", 20.0, 48.0, 1.8, 16.6],
  ["lobia", "Alasandalu (black-eyed peas), dry", "pulse", "g", 23.5, 49.4, 1.3, 10.6, { aka: ["lobia", "cowpeas"] }],
  ["horse_gram", "Horse gram (ulavalu), dry", "pulse", "g", 21.7, 51.9, 0.6, 7.9, { aka: ["ulavalu", "kulthi"] }],
  ["besan", "Besan (gram flour)", "pulse", "g", 22.4, 47.0, 6.7, 10.8, { aka: ["senaga pindi"] }],
  ["putnalu", "Roasted gram (putnalu)", "pulse", "g", 22.5, 52.0, 5.3, 10.0, { aka: ["dalia", "putnala pappu"] }],
  ["soya_chunks", "Soya chunks (meal maker), dry", "soy", "g", 52.0, 20.0, 0.5, 13.0, { al: ["soy"] }],
  ["tofu", "Tofu, firm", "soy", "g", 17.3, 0.5, 8.7, 2.3, { al: ["soy"] }],

  // Vegetables (raw)
  ["veg_mixed", "Mixed vegetables (beans, carrot, cabbage, peas)", "vegetable", "g", 1.8, 5.5, 0.2, 3.2],
  ["spinach", "Spinach (palakura)", "leafy", "g", 2.1, 2.0, 0.6, 2.4, { aka: ["palak"] }],
  ["amaranth", "Amaranth leaves (thotakura)", "leafy", "g", 3.0, 2.5, 0.5, 4.0],
  ["gongura", "Gongura (sorrel leaves)", "leafy", "g", 1.7, 5.0, 1.1, 2.5],
  ["methi_leaves", "Fenugreek leaves (menthi koora)", "leafy", "g", 4.0, 4.0, 0.9, 4.9],
  ["greens", "Leafy greens, mixed", "leafy", "g", 2.5, 2.5, 0.5, 2.8],
  ["cabbage", "Cabbage", "vegetable", "g", 1.3, 3.3, 0.1, 2.5],
  ["cauliflower", "Cauliflower", "vegetable", "g", 1.9, 3.0, 0.3, 2.0],
  ["carrot", "Carrot", "vegetable", "g", 0.9, 6.8, 0.2, 2.8],
  ["beans", "French beans", "vegetable", "g", 1.8, 4.3, 0.2, 2.7],
  ["beetroot", "Beetroot", "vegetable", "g", 1.6, 7.0, 0.2, 2.8],
  ["brinjal", "Brinjal (vankaya)", "vegetable", "g", 1.0, 2.9, 0.2, 3.0],
  ["okra", "Okra (bendakaya)", "vegetable", "g", 1.9, 4.3, 0.2, 3.2],
  ["bottle_gourd", "Bottle gourd (sorakaya)", "vegetable", "g", 0.6, 2.5, 0.1, 1.2],
  ["ridge_gourd", "Ridge gourd (beerakaya)", "vegetable", "g", 1.0, 2.9, 0.2, 1.1],
  ["bitter_gourd", "Bitter gourd (kakarakaya)", "vegetable", "g", 1.0, 0.9, 0.2, 2.8],
  ["ivy_gourd", "Ivy gourd (dondakaya)", "vegetable", "g", 1.2, 2.0, 0.1, 2.5],
  ["drumstick", "Drumstick (munagakaya)", "vegetable", "g", 2.1, 3.7, 0.2, 4.8],
  ["capsicum", "Capsicum", "vegetable", "g", 0.9, 2.9, 0.2, 1.7],
  ["green_peas", "Green peas", "vegetable", "g", 5.4, 9.4, 0.4, 5.1],
  ["potato", "Potato", "vegetable", "g", 2.0, 15.4, 0.1, 2.1],
  ["sweet_potato", "Sweet potato", "vegetable", "g", 1.6, 17.1, 0.1, 3.0],
  ["pumpkin", "Pumpkin", "vegetable", "g", 1.0, 6.0, 0.1, 0.5],
  ["raw_banana", "Raw banana (aratikaya)", "vegetable", "g", 1.3, 29.6, 0.4, 2.3],
  ["mushroom", "Mushroom", "vegetable", "g", 3.1, 2.3, 0.3, 1.0],
  ["cucumber", "Cucumber", "vegetable", "g", 0.7, 3.1, 0.1, 0.5],
  ["tomato", "Tomato", "vegetable", "g", 0.9, 2.7, 0.2, 1.2],
  ["onion", "Onion", "vegetable", "g", 1.1, 7.6, 0.1, 1.7],
  ["sweet_corn", "Sweet corn kernels", "vegetable", "g", 3.3, 16.7, 1.4, 2.0, { aka: ["mokka jonna"] }],
  ["salad_mix", "Salad vegetables (cucumber, carrot, tomato, onion)", "vegetable", "g", 0.9, 4.0, 0.2, 1.5],

  // Fruit (edible portion)
  ["guava", "Guava (jama)", "fruit", "g", 2.6, 8.9, 1.0, 5.4, { g: 150 }],
  ["papaya", "Papaya", "fruit", "g", 0.5, 9.1, 0.3, 1.7],
  ["apple", "Apple", "fruit", "g", 0.3, 11.4, 0.2, 2.4, { g: 150 }],
  ["banana", "Banana", "fruit", "g", 1.1, 20.2, 0.3, 2.6, { g: 100 }],
  ["orange", "Orange / mosambi", "fruit", "g", 0.9, 9.4, 0.1, 2.4, { g: 130 }],
  ["pomegranate", "Pomegranate arils", "fruit", "g", 1.7, 14.7, 1.2, 4.0],
  ["mango", "Mango", "fruit", "g", 0.8, 13.4, 0.4, 1.6],
  ["watermelon", "Watermelon", "fruit", "g", 0.6, 7.2, 0.2, 0.4],
  ["grapes", "Grapes", "fruit", "g", 0.7, 17.2, 0.2, 0.9],
  ["sapota", "Sapota (chikoo)", "fruit", "g", 0.4, 14.7, 1.1, 5.3],
  ["custard_apple", "Custard apple (seethaphal)", "fruit", "g", 2.1, 19.2, 0.3, 4.4],
  ["pineapple", "Pineapple", "fruit", "g", 0.5, 11.7, 0.1, 1.4],
  ["muskmelon", "Muskmelon", "fruit", "g", 0.8, 7.3, 0.2, 0.9],
  ["amla", "Amla (usirikaya)", "fruit", "g", 0.5, 10.0, 0.1, 3.4],
  ["dates", "Dates (khajur)", "fruit", "g", 1.8, 68.3, 0.2, 6.7],

  // Dairy and eggs
  ["milk_toned", "Toned milk (3% fat)", "dairy", "ml", 3.2, 4.7, 3.0, 0, { diet: "veg", al: M }],
  ["milk_double_toned", "Double-toned milk (1.5% fat)", "dairy", "ml", 3.2, 4.8, 1.5, 0, { diet: "veg", al: M }],
  ["milk_full", "Full-cream milk (6% fat)", "dairy", "ml", 3.2, 4.8, 6.0, 0, { diet: "veg", al: M }],
  ["curd", "Curd (perugu), from toned milk", "dairy", "g", 3.2, 4.7, 3.0, 0, { diet: "veg", al: M, aka: ["dahi", "yogurt", "perugu"] }],
  ["buttermilk", "Buttermilk (majjiga)", "dairy", "ml", 1.1, 1.6, 1.0, 0, { diet: "veg", al: M, aka: ["majjiga", "chaas"] }],
  ["paneer", "Paneer", "dairy", "g", 18.3, 1.5, 20.8, 0, { diet: "veg", al: M }],
  ["egg", "Egg, whole", "egg", "pc", 6.3, 0.35, 4.75, 0, { g: 50, diet: "egg", al: ["egg"], aka: ["guddu", "anda"] }],
  ["egg_white", "Egg white", "egg", "pc", 3.6, 0.23, 0.07, 0, { g: 33, diet: "egg", al: ["egg"] }],

  // Meat and fish (raw, boneless edible weight)
  ["chicken", "Chicken, skinless boneless", "meat", "g", 21.5, 0, 3.5, 0, { diet: "nonveg", aka: ["kodi"] }],
  ["chicken_breast", "Chicken breast, skinless", "meat", "g", 22.5, 0, 2.6, 0, { diet: "nonveg" }],
  ["mutton", "Mutton (goat), lean", "meat", "g", 20.6, 0, 2.3, 0, { diet: "nonveg", aka: ["mamsam"] }],
  ["fish", "Fish (rohu, murrel, seer)", "fish", "g", 18.0, 0, 2.5, 0, { diet: "nonveg", al: ["fish"], aka: ["chepa"] }],
  ["sardine", "Sardine (kavalu / mathi)", "fish", "g", 19.0, 0, 9.0, 0, { diet: "nonveg", al: ["fish"] }],
  ["mackerel", "Mackerel (kanagurtha / bangda)", "fish", "g", 19.0, 0, 6.0, 0, { diet: "nonveg", al: ["fish"] }],
  ["prawns", "Prawns (royyalu)", "fish", "g", 20.1, 0.2, 0.5, 0, { diet: "nonveg", al: ["shellfish"] }],

  // Nuts, seeds and fats
  ["peanuts", "Peanuts (palli)", "nut_seed", "g", 23.7, 17.3, 39.6, 10.4, { al: ["peanut"], aka: ["groundnut", "palli", "verusenaga"] }],
  ["almonds", "Almonds", "nut_seed", "g", 21.2, 9.6, 49.9, 12.5, { al: ["tree_nut"], aka: ["badam"] }],
  ["cashew", "Cashew", "nut_seed", "g", 18.2, 30.2, 43.8, 3.3, { al: ["tree_nut"], aka: ["kaju", "jeedipappu"] }],
  ["walnuts", "Walnuts", "nut_seed", "g", 15.2, 7.0, 65.2, 6.7, { al: ["tree_nut"] }],
  ["flaxseed", "Flaxseed (avise ginjalu)", "nut_seed", "g", 18.3, 1.6, 42.2, 27.3],
  ["sesame", "Sesame (nuvvulu)", "nut_seed", "g", 17.7, 11.7, 49.7, 11.8, { al: ["sesame"], aka: ["til"] }],
  ["coconut", "Fresh coconut, grated", "nut_seed", "g", 3.4, 6.3, 33.5, 9.0, { aka: ["kobbari"] }],
  ["oil", "Cooking oil", "fat", "g", 0, 0, 100, 0, { aka: ["groundnut oil", "rice bran oil", "sunflower oil", "nune"] }],
  ["ghee", "Ghee (neyyi)", "fat", "g", 0, 0, 99.5, 0, { diet: "veg", al: M }],
  ["butter", "Butter", "fat", "g", 0.9, 0.1, 81.0, 0, { diet: "veg", al: M }],
  ["sugar", "Sugar", "sugar", "g", 0, 100, 0, 0],
  ["jaggery", "Jaggery (bellam)", "sugar", "g", 0.4, 95.0, 0.1, 0],
  ["honey", "Honey", "sugar", "g", 0.3, 82.0, 0, 0.2],

  // Chutneys and condiments
  ["peanut_chutney", "Peanut chutney", "condiment", "g", 8.3, 7.0, 15.0, 4.0, { src: RECIPE, al: ["peanut"] }],
  ["coconut_chutney", "Coconut-putnalu chutney", "condiment", "g", 4.8, 10.3, 15.0, 4.7, { src: RECIPE }],
  ["tomato_pachadi", "Tomato pachadi", "condiment", "g", 1.5, 4.5, 3.3, 1.6, { src: RECIPE }],
  ["mint_chutney", "Mint-coriander chutney", "condiment", "g", 3.0, 8.0, 1.0, 4.0, { src: RECIPE }],
  ["pickle", "Pickle (avakaya etc.)", "condiment", "g", 1.0, 5.0, 15.0, 2.0, { src: RECIPE }],

  // Cooked dishes (for logging; plans use raw ingredients)
  ["dal_cooked", "Dal, cooked home-style", "dish", "g", 4.0, 10.5, 1.8, 1.6, { src: RECIPE, aka: ["pappu"] }],
  ["sambar", "Sambar", "dish", "g", 2.4, 6.5, 1.6, 2.0, { src: RECIPE }],
  ["rasam", "Rasam (charu)", "dish", "g", 0.8, 3.0, 0.8, 0.6, { src: RECIPE, aka: ["charu"] }],
  ["veg_curry", "Vegetable curry / poriyal", "dish", "g", 2.0, 7.0, 4.0, 3.0, { src: RECIPE, aka: ["koora", "sabzi", "fry"] }],
  ["chole_curry", "Chole / rajma curry", "dish", "g", 6.0, 15.0, 4.5, 5.0, { src: RECIPE }],
  ["paneer_butter_masala", "Paneer butter masala", "dish", "g", 8.0, 7.0, 17.0, 1.0, { src: RECIPE, diet: "veg", al: M }],
  ["palak_paneer", "Palak paneer", "dish", "g", 7.0, 5.0, 11.0, 2.0, { src: RECIPE, diet: "veg", al: M }],
  ["chicken_curry", "Chicken curry", "dish", "g", 14.0, 4.0, 8.0, 0.8, { src: RECIPE, diet: "nonveg" }],
  ["fish_curry", "Fish curry (chepala pulusu)", "dish", "g", 11.0, 4.0, 5.0, 0.8, { src: RECIPE, diet: "nonveg", al: ["fish"] }],
  ["egg_curry", "Egg curry", "dish", "g", 7.0, 4.0, 9.0, 0.8, { src: RECIPE, diet: "egg", al: ["egg"] }],
  ["chicken_biryani", "Chicken biryani", "dish", "g", 7.5, 22.0, 7.0, 0.8, { src: RECIPE, diet: "nonveg" }],
  ["veg_biryani", "Vegetable biryani", "dish", "g", 3.5, 24.0, 6.0, 1.5, { src: RECIPE }],
  ["curd_rice", "Curd rice (perugu annam)", "dish", "g", 3.0, 18.0, 2.5, 0.4, { src: RECIPE, diet: "veg", al: M }],
  ["lemon_rice", "Lemon rice / pulihora", "dish", "g", 2.5, 25.0, 4.5, 1.0, { src: RECIPE, aka: ["pulihora", "tamarind rice"] }],
  ["khichdi", "Khichdi", "dish", "g", 4.5, 18.0, 2.5, 2.0, { src: RECIPE }],
  ["upma", "Upma", "dish", "g", 3.2, 18.0, 4.5, 1.5, { src: RECIPE, al: W }],
  ["poha_cooked", "Poha (atukulu upma), cooked", "dish", "g", 2.8, 22.0, 4.0, 1.4, { src: RECIPE }],
  ["pongal", "Ven pongal", "dish", "g", 4.0, 20.0, 4.5, 1.2, { src: RECIPE, diet: "veg", al: M }],
  ["masala_dosa", "Masala dosa", "dish", "pc", 6.0, 42.0, 10.0, 3.5, { g: 200, src: RECIPE }],
  ["uttapam", "Uttapam", "dish", "pc", 5.5, 30.0, 5.0, 2.5, { g: 120, src: RECIPE }],
  ["medu_vada", "Medu vada", "snack", "pc", 4.5, 11.0, 8.0, 2.0, { g: 45, src: RECIPE, aka: ["garelu"] }],
  ["puri", "Puri", "dish", "pc", 1.8, 10.0, 5.5, 1.2, { g: 25, src: RECIPE, al: W }],
  ["parotta", "Parotta", "dish", "pc", 6.0, 40.0, 12.0, 1.5, { g: 90, src: RECIPE, al: W }],
  ["samosa", "Samosa", "snack", "pc", 3.5, 22.0, 12.0, 2.0, { g: 70, src: RECIPE, al: W }],
  ["mirchi_bajji", "Mirchi bajji", "snack", "pc", 2.5, 12.0, 8.0, 2.0, { g: 60, src: RECIPE }],
  ["namkeen", "Namkeen / mixture", "snack", "g", 13.0, 43.0, 35.0, 5.0, { src: RECIPE, al: ["peanut"] }],
  ["gulab_jamun", "Gulab jamun", "snack", "pc", 1.8, 22.0, 6.0, 0.2, { g: 40, src: RECIPE, diet: "veg", al: M }],
  ["besan_laddu", "Besan laddu", "snack", "pc", 3.0, 17.0, 9.0, 1.5, { g: 35, src: RECIPE, diet: "veg", al: M }],
  ["marie_biscuit", "Marie biscuit", "snack", "pc", 0.5, 5.3, 0.8, 0.1, { g: 7, src: RECIPE, al: W }],
  ["osmania_biscuit", "Osmania biscuit", "snack", "pc", 0.8, 7.5, 2.6, 0.2, { g: 12, src: RECIPE, al: [...W, ...M], diet: "veg" }],
  ["dark_chocolate", "Dark chocolate (70%)", "snack", "g", 7.8, 35.0, 42.6, 10.9, { al: M, diet: "veg" }],

  // Drinks (per cup)
  ["tea_milk_sugar", "Tea with milk and 1 tsp sugar", "beverage", "pc", 2.56, 8.76, 2.4, 0, { g: 150, src: RECIPE, diet: "veg", al: M, aka: ["chai"] }],
  ["tea_milk_half_sugar", "Tea with milk and ½ tsp sugar", "beverage", "pc", 2.56, 6.26, 2.4, 0, { g: 150, src: RECIPE, diet: "veg", al: M }],
  ["coffee_milk_sugar", "Filter coffee with milk and 1 tsp sugar", "beverage", "pc", 3.2, 9.7, 3.0, 0, { g: 150, src: RECIPE, diet: "veg", al: M }],
  ["irani_chai", "Irani chai", "beverage", "pc", 3.5, 15.0, 4.5, 0, { g: 150, src: RECIPE, diet: "veg", al: M }],
  ["black_coffee", "Black coffee / green tea, no sugar", "beverage", "pc", 0.3, 0, 0, 0, { g: 150, src: RECIPE }],
  ["coconut_water", "Tender coconut water", "beverage", "ml", 0.7, 3.7, 0.2, 1.1],
];

const DEFAULT_DIET: Partial<Record<FoodCategory, DietTag>> = {
  dairy: "veg", egg: "egg", meat: "nonveg", fish: "nonveg", dish: "veg", snack: "veg", beverage: "veg",
};

export const FOODS: FoodSeed[] = ROWS.map(([key, name, category, unit, p, c, f, fib, x = {}]) => {
  const macros = { protein_g: p, carbs_g: c, fat_g: f, fibre_g: fib };
  return {
    key,
    name,
    category,
    unit,
    ...macros,
    kcal: Math.round(kcalOf(macros) * 10) / 10,
    grams_per_piece: x.g ?? null,
    cooked_factor: x.cf ?? null,
    aliases: x.aka ?? [],
    source: x.src ?? "IFCT 2017 / USDA FDC (approx.)",
    kind: category === "dish" || category === "snack" || x.src === RECIPE ? "dish" : "ingredient",
    diet: x.diet ?? DEFAULT_DIET[category] ?? "vegan",
    allergens: x.al ?? [],
  };
});

export const FOOD_INDEX = new Map(FOODS.map((f) => [f.key, f]));
