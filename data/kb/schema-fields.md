# LeaseLens Extraction Schema

Fields the app should extract from each lease. For every field return the value, the page or section cited, and a confidence. Use null when the lease is silent (do not guess). Formats: date (YYYY-MM-DD), money (USD number), percent (number, 0 to 100), text, yes/no, enum.

## Parties and premises
| Field | Definition | Format |
| --- | --- | --- |
| landlord_name | Legal name of the landlord entity | text |
| tenant_name | Legal name of the tenant entity | text |
| tenant_entity_type | Corporation, LLC, individual, shell or single-purpose, public company | enum |
| premises_address | Street address and suite of the leased premises | text |
| property_type | office, retail, industrial, lab, medical, ground, other | enum |
| premises_rsf | Rentable square feet of the premises | number |
| tenant_pro_rata_share | Tenant's proportionate share of the building or center | percent |

## Term
| Field | Definition | Format |
| --- | --- | --- |
| lease_date | Date the lease was signed | date |
| commencement_date | Lease term start | date |
| rent_commencement_date | Date base rent begins | date |
| expiration_date | Lease term end | date |
| renewal_options | Number, length, notice window, rent method (fixed, formula, FMV) and conditions | text |
| early_termination_right | Whether the tenant can terminate early, with date, notice and fee | text |

## Rent
| Field | Definition | Format |
| --- | --- | --- |
| initial_base_rent | Starting annual or monthly base rent and the basis (per sf per year or per month) | money |
| escalation_terms | Fixed percent, step schedule, CPI formula with cap or floor, or none | text |
| free_rent | Months of abatement and what it covers | text |
| ti_allowance | Tenant improvement allowance per sf or total, and repayment terms | money |
| percentage_rent | Percentage rent rate and breakpoint (retail) | text |

## Expenses
| Field | Definition | Format |
| --- | --- | --- |
| expense_structure | Gross, modified gross, base year, expense stop, NNN | enum |
| base_year_or_stop | Base year or expense stop amount | text |
| expense_cap | Any cap on expense increases: percent, cumulative or not, what it covers | text |
| expense_exclusions_audit | Notable exclusions from recoverable expenses and tenant audit rights | text |
| tax_and_insurance_pass_through | How taxes and landlord insurance are recovered | text |

## Security
| Field | Definition | Format |
| --- | --- | --- |
| security_deposit | Cash deposit amount, or LC amount and form | money |
| guaranty | Guarantor, type (full, limited, burn-off, good guy) and cap | text |

## Rights and options
| Field | Definition | Format |
| --- | --- | --- |
| assignment_sublet_terms | Consent standard, permitted transfers, change of control, recapture, profit sharing | text |
| expansion_rofr_rofo | Tenant rights to expansion space or to buy the property, with type and duration | text |
| landlord_relocation_right | Whether the landlord can relocate the tenant and tenant protections | yes/no and text |

## Restrictions
| Field | Definition | Format |
| --- | --- | --- |
| permitted_use | Permitted use clause and prohibited uses | text |
| exclusive_use_radius_cotenancy | Exclusives granted, radius restriction, co-tenancy and go-dark provisions | text |
| parking | Parking ratio, reserved spaces and fees | text |

## Risk allocation
| Field | Definition | Format |
| --- | --- | --- |
| maintenance_responsibility | Who repairs roof, structure, HVAC, parking and capital items | text |
| alterations_restoration | Consent for alterations and removal or restoration at lease end | text |
| casualty_condemnation | Restoration duty, termination rights, thresholds and abatement | text |
| default_remedies | Cure periods and landlord remedies | text |
| landlord_liability_limit | Exculpation or limitation of landlord liability | text |
| environmental_provisions | Hazardous materials indemnities and baseline | text |

## Other
| Field | Definition | Format |
| --- | --- | --- |
| holdover_terms | Holdover rent percentage and consequential damages language | text |
| snda_estoppel | Subordination, SNDA duty, and estoppel delivery period in days | text |
| insurance_requirements | Tenant coverages, limits, additional insured and waiver of subrogation | text |
| amendments_and_side_letters | Whether amendments or side letters modify the lease | yes/no and text |
