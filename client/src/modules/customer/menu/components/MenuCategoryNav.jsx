import React from "react";
import { Coffee, CupSoda, Flame, CakeSlice, Sandwich, Sparkles } from "lucide-react";

export default function MenuCategoryNav({
  categories = [],
  activeCategory = "all",
  onSelectCategory,
}) {
  const getCategoryIcon = (iconName) => {
    switch (iconName) {
      case "Coffee":
        return <Coffee size={20} className="cat-icon" />;
      case "CupSoda":
        return <CupSoda size={20} className="cat-icon" />;
      case "Flame":
        return <Flame size={20} className="cat-icon" />;
      case "CakeSlice":
        return <CakeSlice size={20} className="cat-icon" />;
      case "Sandwich":
        return <Sandwich size={20} className="cat-icon" />;
      case "Sparkles":
        return <Sparkles size={20} className="cat-icon" />;
      default:
        return <Coffee size={20} className="cat-icon" />;
    }
  };

  return (
    <nav className="menu-categories-navbar" aria-label="أقسام المينيو">
      <div className="menu-categories-scroll-wrapper">
        {categories.map((cat, index) => {
          // Unique id per pill: prevents undefined/duplicate ids from marking
          // every category as active at the same time.
          const catId = cat.id ?? `cat-${index}`;
          const isActive = activeCategory === catId;
          return (
            <button
              key={catId}
              type="button"
              className={`menu-category-pill-btn ${isActive ? "active-pill" : ""}`}
              onClick={() => onSelectCategory(catId)}
            >
              <div className="pill-icon-container">
                {getCategoryIcon(cat.icon)}
              </div>
              <span className="pill-title-text">{cat.title}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
