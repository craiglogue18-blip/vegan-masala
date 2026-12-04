const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, dependencies = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, {
    exports,
    require: name => dependencies[name],
    URL,
    URLSearchParams,
  });
  return exports;
}

const recipePost = load("src/lib/social/core/recipe-post.ts");
const { selectKitchenSocialPosts } = load("src/lib/kitchen-social-posts.ts", {
  "server-only": {},
  "next/cache": { unstable_cache: fn => fn },
  "@/lib/publisher/content": {},
  "@/lib/social/core/queue": {},
  "@/lib/social/core/recipe-post": recipePost,
});

test("a promoted app sharing a recipe slug cannot replace that recipe’s original social post", () => {
  const slug = "vegetable-bhuna";
  const olderRecipePost = {
    slug,
    status: "posted",
    contentType: "recipe",
    postedAt: "2026-10-24T10:40:00.000Z",
    url: `https://vegan-masala.com/recipes/${slug}/?utm_source=facebook`,
    platform: "facebook",
    publishedUrl: "/reel/1468619811855222/",
  };
  const newerAdvert = {
    ...olderRecipePost,
    postedAt: "2026-11-03T08:52:00.000Z",
    url: "https://recipeworks.studio/make-cooking-videos",
    publishedUrl: "/reel/1117597270976346/",
  };

  const selected = selectKitchenSocialPosts([slug], [newerAdvert, olderRecipePost]);
  assert.equal(selected[slug].length, 1);
  assert.equal(selected[slug][0].href, "https://www.facebook.com/reel/1468619811855222/");
});

test("recipe matching accepts tracked links and rejects lookalike hosts and other pages", () => {
  const slug = "vegan-garlic-naan";
  const matches = url => recipePost.isRecipePost({ slug, url });
  assert.ok(matches(`/recipes/${slug}?utm_campaign=from_craigs_kitchen`));
  assert.ok(matches(`https://www.vegan-masala.com/recipes/${slug}#recipe-video`));
  assert.equal(matches(`https://www.vegan-masala.com.example.com/recipes/${slug}`), false);
  assert.equal(matches("https://www.vegan-masala.com/recipes/vegan-tikka"), false);
  assert.equal(matches("https://www.vegan-masala.com/store"), false);
  assert.equal(recipePost.isRecipePost({ slug, url: `/recipes/${slug}`, contentType: "store" }), false);
});
