import type { Profile } from './client';

const CITIES = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'];
const DIETS = [['veg', 'Vegetarian'], ['jain', 'Jain'], ['eggetarian', 'Eggetarian'], ['nonveg', 'Everything']] as const;
const ALLERGENS = [['dairy', 'Dairy'], ['gluten', 'Gluten'], ['soy', 'Soy'], ['peanut', 'Peanut'], ['tree_nut', 'Tree nuts'], ['egg', 'Egg'], ['shellfish', 'Shellfish']] as const;
const known: readonly string[] = ALLERGENS.map(([id]) => id);

export function ProfileFields({ value }: { value?: Profile }) {
  return (
    <>
      <div className="pair">
        <div>
          <label htmlFor="city">City</label>
          <select id="city" name="city" defaultValue={value?.city ?? 'Bengaluru'}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>
        </div>
        <div>
          <label htmlFor="budget">Usual budget per order (₹)</label>
          <input id="budget" name="budget" type="number" inputMode="numeric" min={50} step={1} defaultValue={value?.budget ?? ''} placeholder="Optional" />
        </div>
      </div>
      <div>
        <label htmlFor="address">Delivery address</label>
        <input id="address" name="address" required minLength={5} maxLength={200} defaultValue={value?.address} autoComplete="street-address" aria-describedby="address-hint" />
        <p className="hint" id="address-hint">Deliveries are simulated, so a made-up address is fine. Times are measured from the city centre.</p>
      </div>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="choices">{DIETS.map(([id, name]) => <label key={id}><input type="radio" name="diet" value={id} defaultChecked={(value?.diet ?? 'veg') === id} /><span>{name}</span></label>)}</div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <div className="choices allergens">{ALLERGENS.map(([id, name]) => <label key={id}><input type="checkbox" name="allergens" value={id} defaultChecked={value?.allergens.includes(id)} /><span>{name}</span></label>)}</div>
        <p className="hint" style={{ marginTop: 8 }}>Dishes that list these can never be added to your cart.</p>
      </fieldset>
      <div>
        <label htmlFor="other">Other allergies</label>
        <input id="other" name="other" defaultValue={value?.allergens.filter((a) => !known.includes(a)).join(', ')} placeholder="Such as fish, sesame" aria-describedby="other-hint" />
        <p className="hint" id="other-hint">Restaurants do not list these, so Genie will warn you but cannot check for them.</p>
      </div>
    </>
  );
}

export function readProfile(form: HTMLFormElement): Profile {
  const data = new FormData(form);
  const budget = String(data.get('budget') ?? '').trim();
  return {
    city: String(data.get('city')), address: String(data.get('address')), diet: String(data.get('diet')), budget: budget ? Number(budget) : null,
    allergens: [...data.getAll('allergens').map(String), ...String(data.get('other') ?? '').split(',').map((s) => s.trim()).filter(Boolean)],
  };
}
