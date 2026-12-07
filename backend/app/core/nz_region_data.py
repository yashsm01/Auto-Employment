"""The 16 New Zealand regions and their towns. Data only: nz_places reads it.

A picker town is a name the user can choose. Its `also` names are suburbs and other
spellings that count as that town. A region's `also` names count for the region but are
not picker towns. A region with no towns can only be ticked whole.
"""

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class TownData:
    name: str
    also: tuple[str, ...] = ()
    search_as: str | None = None


@dataclass(frozen=True)
class RegionData:
    name: str
    island: Literal["North", "South"]
    main_town: str
    towns: tuple[TownData, ...]
    also: tuple[str, ...] = ()


REGIONS: tuple[RegionData, ...] = (
    RegionData(
        "Northland", "North", "Whangārei",
        (
            TownData("Whangārei"),
            TownData("Kerikeri"),
            TownData("Kaitaia"),
            TownData("Dargaville"),
            TownData("Kaikohe"),
        ),
        ("Paihia", "Kawakawa", "Russell", "Ruakaka", "Mangawhai"),
    ),
    RegionData(
        "Auckland", "North", "Auckland", (),
        (
            "Auckland CBD", "North Shore", "Albany", "Takapuna", "Glenfield", "Rosedale",
            "Henderson", "Waitākere", "New Lynn", "Avondale", "Manukau", "Manukau City",
            "Māngere", "Ōtāhuhu", "East Tāmaki", "Highbrook", "Penrose", "Ellerslie",
            "Mount Wellington", "Mt Wellington", "Mount Eden", "Mt Eden", "Newmarket",
            "Parnell", "Ponsonby", "Grey Lynn", "Onehunga", "Botany", "Howick", "Papakura",
            "Pukekohe", "Waiuku", "Warkworth", "Wellsford", "Ōrewa", "Silverdale",
            "Whangaparāoa", "Kumeū", "Helensville", "Waiheke Island",
        ),
    ),
    RegionData(
        "Waikato", "North", "Hamilton",
        (
            TownData("Hamilton"),
            TownData("Cambridge"),
            TownData("Te Awamutu"),
            TownData("Taupō"),
            TownData("Tokoroa"),
            TownData("Matamata"),
            TownData("Thames"),
            TownData("Huntly"),
        ),
        (
            "Ngāruawāhia", "Morrinsville", "Paeroa", "Te Kūiti", "Whitianga", "Waihī",
            "Putāruru", "Raglan", "Tūrangi", "Ōtorohanga",
        ),
    ),
    RegionData(
        "Bay of Plenty", "North", "Tauranga",
        (
            TownData("Tauranga", ("Mount Maunganui", "Pāpāmoa")),
            TownData("Rotorua"),
            TownData("Whakatāne"),
            TownData("Te Puke"),
            TownData("Katikati"),
        ),
        ("Kawerau", "Ōpōtiki", "Murupara"),
    ),
    RegionData("Gisborne", "North", "Gisborne", (), ("Tolaga Bay", "Ruatōria")),
    RegionData(
        "Hawke's Bay", "North", "Napier",
        (
            TownData("Napier", ("Taradale",)),
            TownData("Hastings", ("Flaxmere",)),
            TownData("Havelock North"),
            TownData("Waipukurau"),
            TownData("Wairoa"),
        ),
        ("Hawkes Bay", "Waipawa"),
    ),
    RegionData(
        "Taranaki", "North", "New Plymouth",
        (
            TownData("New Plymouth"),
            TownData("Hāwera"),
            TownData("Stratford"),
        ),
        ("Inglewood", "Waitara", "Ōpunake", "Eltham"),
    ),
    RegionData(
        "Manawatū-Whanganui", "North", "Palmerston North",
        (
            TownData("Palmerston North"),
            TownData("Whanganui", ("Wanganui",)),
            TownData("Levin"),
            TownData("Feilding"),
            TownData("Dannevirke"),
            TownData("Taihape"),
        ),
        (
            "Manawatu", "Manawatu-Whanganui", "Marton", "Ohakune", "Foxton", "Bulls",
            "Pahiatua", "Raetihi",
        ),
    ),
    RegionData(
        "Wellington", "North", "Wellington City",
        (
            TownData(
                "Wellington City",
                (
                    "Wellington", "Te Aro", "Thorndon", "Johnsonville", "Newtown",
                    "Kilbirnie", "Karori", "Miramar", "Tawa",
                ),
                search_as="Wellington",
            ),
            TownData("Lower Hutt", ("Petone", "Naenae", "Wainuiomata", "Seaview", "Hutt City")),
            TownData("Upper Hutt", ("Trentham", "Silverstream")),
            TownData("Porirua", ("Paremata", "Whitby", "Titahi Bay")),
            TownData("Kāpiti Coast", ("Kapiti", "Paraparaumu", "Waikanae", "Ōtaki", "Raumati")),
            TownData(
                "Wairarapa",
                ("Masterton", "Carterton", "Greytown", "Featherston", "Martinborough"),
            ),
        ),
    ),
    RegionData(
        "Tasman", "South", "Richmond",
        (
            TownData("Richmond"),
            TownData("Motueka"),
            TownData("Tākaka"),
        ),
        ("Māpua", "Brightwater", "Wakefield", "Murchison"),
    ),
    RegionData("Nelson", "South", "Nelson", (), ("Stoke", "Tāhunanui")),
    RegionData(
        "Marlborough", "South", "Blenheim",
        (TownData("Blenheim"), TownData("Picton")),
        ("Renwick", "Havelock"),
    ),
    RegionData(
        "West Coast", "South", "Greymouth",
        (
            TownData("Greymouth"),
            TownData("Westport"),
            TownData("Hokitika"),
        ),
        ("Reefton", "Runanga", "Franz Josef"),
    ),
    RegionData(
        "Canterbury", "South", "Christchurch",
        (
            TownData(
                "Christchurch",
                (
                    "Christchurch Central", "Riccarton", "Hornby", "Addington", "Papanui",
                    "Sydenham", "Wigram", "Richmond", "Sockburn", "Linwood", "St Albans",
                    "Burnside", "Halswell", "Lyttelton",
                ),
            ),
            TownData("Rolleston"),
            TownData("Lincoln"),
            TownData("Rangiora"),
            TownData("Kaiapoi"),
            TownData("Ashburton"),
            TownData("Timaru"),
            TownData("Kaikōura"),
            TownData("Waimate"),
        ),
        (
            "Temuka", "Geraldine", "Methven", "Darfield", "Oxford", "Amberley",
            "Hanmer Springs", "Twizel", "Fairlie", "Leeston", "Prebbleton", "Woodend",
            "Pegasus", "Akaroa",
        ),
    ),
    RegionData(
        "Otago", "South", "Dunedin",
        (
            TownData("Dunedin", ("Mosgiel", "Port Chalmers")),
            TownData("Queenstown", ("Frankton", "Arrowtown")),
            TownData("Wānaka"),
            TownData("Oamaru"),
            TownData("Alexandra"),
            TownData("Cromwell"),
            TownData("Balclutha"),
        ),
        ("Clyde", "Milton", "Ranfurly", "Roxburgh"),
    ),
    RegionData(
        "Southland", "South", "Invercargill",
        (
            TownData("Invercargill"),
            TownData("Gore"),
            TownData("Te Anau"),
            TownData("Winton"),
        ),
        ("Bluff", "Riverton", "Mataura", "Lumsden", "Otautau"),
    ),
)
