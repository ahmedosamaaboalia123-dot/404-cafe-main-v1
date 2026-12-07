import { ChevronDown } from "lucide-react";
import "./Select.css";

function Select({
    label,
    name,
    value,
    onChange,
    options = [],
    groups = null,
    placeholder = "اختر",
    required = false,
    disabled = false,
    children,
    id,
    className = "",
    ...rest
}){
    const hasChildren = Boolean(children);

    return (
        <div className={`select-field ${className}`.trim()}>
            {label && (
                <label htmlFor={id}>
                    {label}
                    {required && <span className="required"> *</span>}
                </label>
            )}
            <div className="select-wrapper">
                <select
                    id={id}
                    name={name}
                    value={value}
                    onChange={onChange}
                    disabled={disabled}
                    {...rest}
                >
                    {hasChildren ? (
                        children
                    ) : (
                        <>
                            {placeholder !== null && placeholder !== undefined && (
                                <option value="">{placeholder}</option>
                            )}
                            {Array.isArray(groups) && groups.length > 0
                                ? groups.map((grp) => (
                                    <optgroup key={grp.label} label={grp.label}>
                                        {(grp.options || []).map((item) => (
                                            <option key={item.value} value={item.value}>
                                                {item.label}
                                            </option>
                                        ))}
                                    </optgroup>
                                ))
                                : options.map(item => (
                                    <option key={item.value} value={item.value}>
                                        {item.label}
                                    </option>
                                ))
                            }
                        </>
                    )}
                </select>
                <ChevronDown className="select-arrow" size={18} />
            </div>
        </div>
    );
}

export default Select;

